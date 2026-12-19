/* ================================================================== */
/*  Motor de automatización: corre ANTES de la IA con cada mensaje.     */
/*  Orden: baja (BAJA) → opt-in automático → flujo en curso → reglas →  */
/*  disparadores de flujos → fuera de horario. Si algo responde, la IA  */
/*  no contesta ese mensaje.                                            */
/* ================================================================== */
import { db, ahora, leerAjuste } from './db.js'
import { sincronizarContactos, obtenerContacto, crearContacto, actualizarContacto, normalizarEtiquetas, ETAPAS } from './datos.js'
import { registrarMensaje, marcarPendiente, pausarBot, obtenerCliente } from '../panel.js'
import { registrarEvento } from './http.js'
import { dispararWebhook } from './webhooks.js'
import { procesarCodigoAnuncio, quitarCodigo } from './meta.js'

export const AJUSTES_GENERALES = {
    nombre: 'Mi negocio',
    colorPrimario: '#0f766e',
    whatsappNumero: '',
    horario: {
        activo: false,
        zona: 'America/Argentina/Buenos_Aires',
        dias: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ abierto: d >= 1 && d <= 5, desde: '09:00', hasta: '18:00' })),
        mensajeFuera: 'Gracias por escribirnos 🙌 Ahora estamos fuera de horario; te respondemos apenas volvamos.',
        responderFuera: false,
    },
    optInAuto: true,
    etiquetaOptIn: 'respondio',
    playbook: { activo: false, contactado: '', calificado: '', ganado: '', perdido: '' },
    webhookUrl: '',
}
export const ajustesGenerales = () => leerAjuste('general', AJUSTES_GENERALES)

const PALABRAS_BAJA = ['baja', 'stop', 'no me escriban mas', 'no quiero recibir mas mensajes']

const normalizar = (t) =>
    String(t ?? '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^\p{L}\p{N} ]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()

export function aplicarVariables(textoBase, contacto, numero) {
    const nombre = String(contacto?.nombre || obtenerCliente(numero)?.nombre || '').trim().split(/\s+/)[0] || ''
    return String(textoBase).replace(/\{nombre\}/g, nombre).replace(/\{telefono\}/g, String(numero))
}

async function responder(enviar, numero, textoRespuesta, autor) {
    await enviar(numero, textoRespuesta)
    registrarMensaje({ numero, rol: 'bot', texto: textoRespuesta, autor })
}

function coincide(textoCliente, palabras, modo = 'contiene') {
    const t = normalizar(textoCliente)
    return palabras.some((p) => {
        const w = normalizar(p)
        if (!w) return false
        if (modo === 'exacta') return t === w
        return (' ' + t + ' ').includes(' ' + w + ' ')
    })
}

/* ---------- Horario de atención ---------- */
export function dentroDeHorario(horario, fecha = new Date()) {
    if (!horario?.activo) return true
    const partes = new Intl.DateTimeFormat('en-US', {
        timeZone: horario.zona || 'America/Argentina/Buenos_Aires',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(fecha)
    const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(partes.find((p) => p.type === 'weekday').value)
    const hhmm = partes.find((p) => p.type === 'hour').value + ':' + partes.find((p) => p.type === 'minute').value
    const d = horario.dias?.[dia]
    if (!d?.abierto) return false
    if (d.desde <= d.hasta) return hhmm >= d.desde && hhmm < d.hasta
    return hhmm >= d.desde || hhmm < d.hasta // horario que cruza la medianoche
}

/* ---------- Flujos ---------- */
const VENCE_FLUJO_MS = 24 * 60 * 60 * 1000

function textoPregunta(paso) {
    const ops = (paso.opciones ?? []).map((o, i) => i + 1 + '. ' + o.texto).join('\n')
    return paso.texto + (ops ? '\n\n' + ops : '')
}

async function ejecutarDesde(flujo, pasos, indice, numero, enviar) {
    let i = indice
    for (let vueltas = 0; vueltas < 50; vueltas++) {
        const paso = pasos[i]
        if (!paso || paso.tipo === 'fin') {
            db.prepare('DELETE FROM flujo_estado WHERE numero = ?').run(numero)
            return
        }
        const contacto = obtenerContacto(numero)
        if (paso.tipo === 'mensaje') {
            await responder(enviar, numero, aplicarVariables(paso.texto, contacto, numero), 'Flujo: ' + flujo.nombre)
        } else if (paso.tipo === 'etiqueta') {
            if (contacto) actualizarContacto(numero, { etiquetas: [...contacto.etiquetas, ...normalizarEtiquetas(paso.etiqueta)] })
        } else if (paso.tipo === 'etapa') {
            if (contacto && ETAPAS.includes(paso.etapa)) actualizarContacto(numero, { etapa: paso.etapa })
        } else if (paso.tipo === 'derivar') {
            if (paso.texto) await responder(enviar, numero, aplicarVariables(paso.texto, contacto, numero), 'Flujo: ' + flujo.nombre)
            marcarPendiente(numero, 'Derivado por el flujo "' + flujo.nombre + '"')
            pausarBot(numero)
            db.prepare('DELETE FROM flujo_estado WHERE numero = ?').run(numero)
            return
        } else if (paso.tipo === 'pregunta') {
            await responder(enviar, numero, aplicarVariables(textoPregunta(paso), contacto, numero), 'Flujo: ' + flujo.nombre)
            db.prepare(
                `INSERT INTO flujo_estado (numero, flujo_id, paso, actualizado) VALUES (?, ?, ?, ?)
                 ON CONFLICT(numero) DO UPDATE SET flujo_id = excluded.flujo_id, paso = excluded.paso, actualizado = excluded.actualizado`
            ).run(numero, flujo.id, i, ahora())
            return
        }
        i++
    }
    db.prepare('DELETE FROM flujo_estado WHERE numero = ?').run(numero)
}

/** destino de una opción: 'siguiente' | 'fin' | número de paso (1 = primero) */
function indiceDestino(destino, actual) {
    if (destino === 'fin') return Infinity
    if (destino === 'siguiente' || destino === undefined || destino === '') return actual + 1
    const n = Number(destino)
    return Number.isInteger(n) && n >= 1 ? n - 1 : actual + 1
}

export async function iniciarFlujo(flujo, numero, enviar) {
    db.prepare('UPDATE flujos SET usos = usos + 1 WHERE id = ?').run(flujo.id)
    registrarEvento(null, 'flujo_iniciado', { numero, detalle: { flujo: flujo.nombre } })
    await ejecutarDesde(flujo, JSON.parse(flujo.pasos || '[]'), 0, numero, enviar)
}

async function continuarFlujo(numero, textoCliente, enviar) {
    const estado = db.prepare('SELECT * FROM flujo_estado WHERE numero = ?').get(numero)
    if (!estado) return false
    const flujo = db.prepare('SELECT * FROM flujos WHERE id = ?').get(estado.flujo_id)
    if (!flujo || !flujo.activo || Date.now() - new Date(estado.actualizado).getTime() > VENCE_FLUJO_MS) {
        db.prepare('DELETE FROM flujo_estado WHERE numero = ?').run(numero)
        return false
    }
    const pasos = JSON.parse(flujo.pasos || '[]')
    const paso = pasos[estado.paso]
    if (!paso || paso.tipo !== 'pregunta') {
        db.prepare('DELETE FROM flujo_estado WHERE numero = ?').run(numero)
        return false
    }
    const t = normalizar(textoCliente)
    const opciones = paso.opciones ?? []
    let elegida = -1
    const n = Number(t)
    if (Number.isInteger(n) && n >= 1 && n <= opciones.length) elegida = n - 1
    else elegida = opciones.findIndex((o) => normalizar(o.texto) && (t === normalizar(o.texto) || t.includes(normalizar(o.texto))))

    if (elegida === -1) {
        // Un mensaje largo que no es una opción: el cliente cambió de tema; sale del flujo y responde la IA.
        if (t.length > 40) {
            db.prepare('DELETE FROM flujo_estado WHERE numero = ?').run(numero)
            return false
        }
        await responder(enviar, numero, 'Respondé con el número de una opción 🙂\n\n' + textoPregunta(paso), 'Flujo: ' + flujo.nombre)
        db.prepare('UPDATE flujo_estado SET actualizado = ? WHERE numero = ?').run(ahora(), numero)
        return true
    }
    await ejecutarDesde(flujo, pasos, indiceDestino(opciones[elegida].ir, estado.paso), numero, enviar)
    return true
}

/* ================================================================== */
/**
 * Procesa un mensaje entrante. Devuelve true si ya se respondió (la IA no debe contestar).
 * enviar(numero, texto): manda por WhatsApp.
 */
export async function procesarEntrante({ numero, texto: textoCliente, enviar }) {
    const ajustes = ajustesGenerales()
    sincronizarContactos()
    if (!obtenerContacto(numero)) crearContacto({ numero, origen: 'whatsapp' })
    // Vino de un anuncio (enlace /w/...): asocia la conversación a la landing y avisa a Meta
    procesarCodigoAnuncio(numero, textoCliente)
    textoCliente = quitarCodigo(textoCliente) || textoCliente
    const contacto = obtenerContacto(numero)
    const t = normalizar(textoCliente)
    const esNuevo = (obtenerCliente(numero)?.mensajes ?? []).filter((m) => m.rol === 'cliente').length <= 1

    if (esNuevo) dispararWebhook('contacto.nuevo', { numero, nombre: contacto?.nombre ?? '' })
    dispararWebhook('mensaje.recibido', { numero, texto: textoCliente })

    // 1. Baja de mensajes masivos
    if (PALABRAS_BAJA.includes(t)) {
        if (contacto) actualizarContacto(numero, { optIn: false })
        registrarEvento(null, 'baja', { numero })
        await responder(enviar, numero, 'Listo, no te vamos a enviar más mensajes masivos. Si nos escribís, te respondemos igual 🙂', 'Sistema')
        return true
    }

    // 2. Opt-in automático: el cliente nos escribió, así que acepta recibir respuestas
    if (ajustes.optInAuto && contacto && !contacto.optIn) {
        const etiquetas = ajustes.etiquetaOptIn ? [...contacto.etiquetas, ...normalizarEtiquetas(ajustes.etiquetaOptIn)] : contacto.etiquetas
        actualizarContacto(numero, { optIn: true, etiquetas })
    }

    // 3. Flujo en curso
    if (await continuarFlujo(numero, textoCliente, enviar)) return true

    // 4. Reglas automáticas por palabra clave
    for (const r of db.prepare('SELECT * FROM reglas WHERE activa = 1 ORDER BY id').all()) {
        if (!coincide(textoCliente, JSON.parse(r.palabras || '[]'), r.coincidencia)) continue
        db.prepare('UPDATE reglas SET usos = usos + 1 WHERE id = ?').run(r.id)
        await responder(enviar, numero, aplicarVariables(r.respuesta, obtenerContacto(numero), numero), 'Regla: ' + r.nombre)
        const c = obtenerContacto(numero)
        if (r.etiqueta && c) actualizarContacto(numero, { etiquetas: [...c.etiquetas, ...normalizarEtiquetas(r.etiqueta)] })
        if (r.derivar) {
            marcarPendiente(numero, 'Regla "' + r.nombre + '"')
            pausarBot(numero)
        }
        return true
    }

    // 5. Flujos que arrancan solos
    for (const f of db.prepare('SELECT * FROM flujos WHERE activo = 1 ORDER BY id').all()) {
        const porPalabra = f.disparador === 'palabra' && coincide(textoCliente, JSON.parse(f.palabras || '[]'))
        const porPrimerMensaje = f.disparador === 'primer_mensaje' && esNuevo
        if (porPalabra || porPrimerMensaje) {
            await iniciarFlujo(f, numero, enviar)
            return true
        }
    }

    // 6. Fuera de horario
    if (ajustes.horario.activo && ajustes.horario.responderFuera && !dentroDeHorario(ajustes.horario)) {
        const reciente = db
            .prepare("SELECT 1 FROM eventos WHERE tipo = 'fuera_horario' AND numero = ? AND fecha > ?")
            .get(numero, new Date(Date.now() - 12 * 3600 * 1000).toISOString())
        if (!reciente) {
            registrarEvento(null, 'fuera_horario', { numero })
            await responder(enviar, numero, aplicarVariables(ajustes.horario.mensajeFuera, contacto, numero), 'Fuera de horario')
        }
        marcarPendiente(numero, 'Escribió fuera del horario de atención')
        return true
    }
    return false
}

/** Mensaje automático al cambiar de etapa (playbook). Solo a contactos con opt-in. */
export async function alCambiarEtapa(numero, etapa, enviar) {
    const ajustes = ajustesGenerales()
    if (!ajustes.playbook?.activo) return
    const plantilla = String(ajustes.playbook[etapa] ?? '').trim()
    const contacto = obtenerContacto(numero)
    if (!plantilla || !contacto?.optIn) return
    try {
        await responder(enviar, numero, aplicarVariables(plantilla, contacto, numero), 'Playbook: ' + etapa)
    } catch (e) {
        console.error('No se pudo enviar el mensaje automático de etapa:', e?.message ?? e)
    }
}
