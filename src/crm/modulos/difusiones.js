/* ================================================================== */
/*  Difusiones: envíos masivos controlados.                             */
/*  - Solo a contactos con opt-in.                                      */
/*  - De a un mensaje, con pausa al azar entre envíos y tope diario,    */
/*    para no disparar los controles anti-spam de WhatsApp.             */
/*  - Si fallan varios seguidos (WhatsApp desconectado), se pausa sola. */
/* ================================================================== */
import { db, ahora } from '../db.js'
import { json, parametro, cuerpo, ruta, texto, registrarEvento } from '../http.js'
import { listarContactos, normalizarNumero, obtenerContacto, crearContacto, actualizarContacto, normalizarEtiquetas, sincronizarContactos, ETAPAS } from '../datos.js'
import { registrarMensaje } from '../../panel.js'
import { aplicarVariables } from '../motor.js'
import { estadoWhatsapp } from '../../conexion.js'
import { normalizarTelefonoAr } from './landings.js'

const PIE_BAJA = '\n\nSi no querés recibir más mensajes, respondé BAJA.'
const MAX_ERRORES_SEGUIDOS = 3

function destinatarios(filtro) {
    return listarContactos({ etapa: filtro.etapa || '', etiqueta: filtro.etiqueta || '', origen: filtro.origen || '', optIn: true })
}

function filaDifusion(d) {
    const r = db
        .prepare(
            `SELECT COUNT(*) AS total, SUM(estado = 'enviado') AS enviados, SUM(estado = 'error') AS errores,
                    SUM(estado = 'pendiente') AS pendientes, SUM(estado = 'omitido') AS omitidos
             FROM difusion_destinos WHERE difusion_id = ?`
        )
        .get(d.id)
    return {
        id: d.id,
        nombre: d.nombre,
        mensaje: d.mensaje,
        filtro: JSON.parse(d.filtro),
        estado: d.estado,
        programada: d.programada,
        intervaloMin: d.intervalo_min,
        intervaloMax: d.intervalo_max,
        topeDiario: d.tope_diario,
        creado: d.creado,
        creadoPor: d.creado_por,
        terminado: d.terminado,
        total: r.total,
        enviados: r.enviados ?? 0,
        errores: r.errores ?? 0,
        pendientes: r.pendientes ?? 0,
        omitidos: r.omitidos ?? 0,
    }
}

function validar(d) {
    const nombre = texto(d.nombre, 80)
    const mensaje = texto(d.mensaje, 1200)
    if (!nombre) return { error: 'Poné un nombre a la difusión.' }
    if (!mensaje) return { error: 'Escribí el mensaje.' }
    const min = Math.round(Number(d.intervaloMin))
    const max = Math.round(Number(d.intervaloMax))
    if (!(min >= 10 && max >= min && max <= 600)) return { error: 'La pausa entre mensajes tiene que ser de al menos 10 segundos (y el máximo mayor o igual al mínimo).' }
    const tope = Math.round(Number(d.topeDiario))
    if (!(tope >= 1 && tope <= 1000)) return { error: 'El tope diario tiene que estar entre 1 y 1000.' }
    const filtro = {
        etapa: ETAPAS.includes(d.filtro?.etapa) ? d.filtro.etapa : '',
        etiqueta: texto(d.filtro?.etiqueta, 30).toLowerCase(),
        origen: texto(d.filtro?.origen, 20),
    }
    let programada = null
    if (d.programada) {
        const f = new Date(d.programada)
        if (isNaN(f)) return { error: 'La fecha programada no es válida.' }
        programada = f.toISOString()
    }
    return { nombre, mensaje, min, max, tope, filtro, programada }
}

/* ---------- Envío en segundo plano ---------- */
let proximoEnvio = 0
let enviando = false
let erroresSeguidos = 0

async function tick(enviar) {
    if (enviando || Date.now() < proximoEnvio) return
    enviando = true
    try {
        // Programadas que ya llegaron a su hora
        db.prepare("UPDATE difusiones SET estado = 'enviando' WHERE estado = 'programada' AND programada <= ?").run(ahora())
        const d = db.prepare("SELECT * FROM difusiones WHERE estado = 'enviando' ORDER BY id LIMIT 1").get()
        if (!d) return
        if (estadoWhatsapp().estado !== 'conectado') return // espera a que WhatsApp esté conectado

        const inicioDia = new Date()
        inicioDia.setHours(0, 0, 0, 0)
        const hoy = db.prepare("SELECT COUNT(*) AS n FROM difusion_destinos WHERE difusion_id = ? AND estado = 'enviado' AND enviado >= ?").get(d.id, inicioDia.toISOString()).n
        if (hoy >= d.tope_diario) return // sigue mañana

        const destino = db.prepare("SELECT * FROM difusion_destinos WHERE difusion_id = ? AND estado = 'pendiente' ORDER BY rowid LIMIT 1").get(d.id)
        if (!destino) {
            db.prepare("UPDATE difusiones SET estado = 'terminada', terminado = ? WHERE id = ?").run(ahora(), d.id)
            registrarEvento(null, 'difusion_terminada', { detalle: { id: d.id, nombre: d.nombre } })
            return
        }
        const contacto = obtenerContacto(destino.numero)
        if (!contacto?.optIn) {
            db.prepare("UPDATE difusion_destinos SET estado = 'omitido', error = 'Sin opt-in (se dio de baja)' WHERE difusion_id = ? AND numero = ?").run(d.id, destino.numero)
            return
        }
        const mensaje = aplicarVariables(d.mensaje, contacto, destino.numero) + PIE_BAJA
        try {
            await Promise.race([enviar(destino.numero, mensaje), new Promise((_, r) => setTimeout(() => r(new Error('tiempo agotado')), 20000))])
            db.prepare("UPDATE difusion_destinos SET estado = 'enviado', enviado = ? WHERE difusion_id = ? AND numero = ?").run(ahora(), d.id, destino.numero)
            registrarMensaje({ numero: destino.numero, rol: 'humano', texto: mensaje, autor: 'Difusión: ' + d.nombre })
            erroresSeguidos = 0
        } catch (e) {
            erroresSeguidos++
            db.prepare("UPDATE difusion_destinos SET estado = 'error', error = ? WHERE difusion_id = ? AND numero = ?").run(String(e?.message ?? e).slice(0, 200), d.id, destino.numero)
            if (erroresSeguidos >= MAX_ERRORES_SEGUIDOS) {
                db.prepare("UPDATE difusiones SET estado = 'pausada' WHERE id = ?").run(d.id)
                registrarEvento(null, 'difusion_pausada', { detalle: { id: d.id, motivo: 'Varios errores seguidos' } })
                erroresSeguidos = 0
            }
        }
        const espera = (d.intervalo_min + Math.random() * (d.intervalo_max - d.intervalo_min)) * 1000
        proximoEnvio = Date.now() + espera
    } catch (e) {
        console.error('Error en difusiones:', e?.message ?? e)
    } finally {
        enviando = false
    }
}

/* ================================================================== */
export function montarDifusiones(server, { enviar }) {
    setInterval(() => tick(enviar), 3000).unref?.()

    server.get(
        '/crm/api/difusiones',
        ruta((req, res) => {
            json(res, { difusiones: db.prepare('SELECT * FROM difusiones ORDER BY id DESC').all().map(filaDifusion), whatsapp: estadoWhatsapp().estado })
        })
    )

    server.get(
        '/crm/api/difusion',
        ruta((req, res) => {
            const d = db.prepare('SELECT * FROM difusiones WHERE id = ?').get(Number(parametro(req, 'id')))
            if (!d) return json(res, { error: 'Esa difusión no existe.' }, 404)
            const destinos = db.prepare('SELECT numero, nombre, estado, error, enviado FROM difusion_destinos WHERE difusion_id = ? ORDER BY rowid').all(d.id)
            json(res, { difusion: filaDifusion(d), destinos })
        })
    )

    // Cuántos contactos recibirían la difusión con este filtro
    server.post(
        '/crm/api/difusiones/alcance',
        ruta(
            (req, res) => {
                const f = cuerpo(req).filtro ?? {}
                const lista = destinatarios(f)
                const sinOptIn = listarContactos({ etapa: f.etapa || '', etiqueta: f.etiqueta || '', origen: f.origen || '' }).length - lista.length
                json(res, { cantidad: lista.length, sinOptIn, muestra: lista.slice(0, 5).map((c) => c.nombre || c.numero) })
            },
            { accion: true }
        )
    )

    // Crear (queda en borrador) o editar un borrador
    server.post(
        '/crm/api/difusiones',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const v = validar(d)
                if (v.error) return json(res, v, 400)
                if (d.id) {
                    const actual = db.prepare('SELECT * FROM difusiones WHERE id = ?').get(Number(d.id))
                    if (!actual) return json(res, { error: 'Esa difusión no existe.' }, 404)
                    if (actual.estado !== 'borrador') return json(res, { error: 'Solo se pueden editar difusiones en borrador.' }, 400)
                    db.prepare('UPDATE difusiones SET nombre = ?, mensaje = ?, filtro = ?, programada = ?, intervalo_min = ?, intervalo_max = ?, tope_diario = ? WHERE id = ?').run(v.nombre, v.mensaje, JSON.stringify(v.filtro), v.programada, v.min, v.max, v.tope, actual.id)
                    return json(res, { ok: true, id: actual.id })
                }
                const r = db
                    .prepare('INSERT INTO difusiones (nombre, mensaje, filtro, programada, intervalo_min, intervalo_max, tope_diario, creado, creado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    .run(v.nombre, v.mensaje, JSON.stringify(v.filtro), v.programada, v.min, v.max, v.tope, ahora(), usuario.nombre)
                registrarEvento(usuario, 'difusion_creada', { detalle: { nombre: v.nombre } })
                json(res, { ok: true, id: Number(r.lastInsertRowid) })
            },
            { accion: true, rol: 'admin' }
        )
    )

    // Acciones: iniciar (arma la lista y arranca o queda programada), pausar, reanudar, cancelar, eliminar
    server.post(
        '/crm/api/difusion/accion',
        ruta(
            (req, res, usuario) => {
                const d = db.prepare('SELECT * FROM difusiones WHERE id = ?').get(Number(parametro(req, 'id')))
                if (!d) return json(res, { error: 'Esa difusión no existe.' }, 404)
                const accion = cuerpo(req).accion
                if (accion === 'iniciar') {
                    if (d.estado !== 'borrador') return json(res, { error: 'Esta difusión ya se inició.' }, 400)
                    const lista = destinatarios(JSON.parse(d.filtro))
                    if (!lista.length) return json(res, { error: 'No hay contactos con opt-in que coincidan con el filtro.' }, 400)
                    db.exec('BEGIN')
                    try {
                        const ins = db.prepare('INSERT OR IGNORE INTO difusion_destinos (difusion_id, numero, nombre) VALUES (?, ?, ?)')
                        for (const c of lista) ins.run(d.id, c.numero, c.nombre)
                        const programada = d.programada && d.programada > ahora()
                        db.prepare('UPDATE difusiones SET estado = ? WHERE id = ?').run(programada ? 'programada' : 'enviando', d.id)
                        db.exec('COMMIT')
                    } catch (e) {
                        db.exec('ROLLBACK')
                        throw e
                    }
                    registrarEvento(usuario, 'difusion_iniciada', { detalle: { id: d.id, nombre: d.nombre, destinos: lista.length } })
                } else if (accion === 'pausar') {
                    if (!['enviando', 'programada'].includes(d.estado)) return json(res, { error: 'No está enviando.' }, 400)
                    db.prepare("UPDATE difusiones SET estado = 'pausada' WHERE id = ?").run(d.id)
                } else if (accion === 'reanudar') {
                    if (d.estado !== 'pausada') return json(res, { error: 'No está pausada.' }, 400)
                    db.prepare("UPDATE difusion_destinos SET estado = 'pendiente', error = NULL WHERE difusion_id = ? AND estado = 'error'").run(d.id)
                    db.prepare("UPDATE difusiones SET estado = 'enviando' WHERE id = ?").run(d.id)
                } else if (accion === 'cancelar') {
                    if (['terminada', 'cancelada', 'borrador'].includes(d.estado)) return json(res, { error: 'No se puede cancelar en este estado.' }, 400)
                    db.prepare("UPDATE difusiones SET estado = 'cancelada', terminado = ? WHERE id = ?").run(ahora(), d.id)
                } else if (accion === 'eliminar') {
                    if (['enviando', 'programada'].includes(d.estado)) return json(res, { error: 'Pausala o cancelala antes de eliminarla.' }, 400)
                    db.prepare('DELETE FROM difusiones WHERE id = ?').run(d.id)
                } else return json(res, { error: 'Acción desconocida.' }, 400)
                registrarEvento(usuario, 'difusion_' + accion, { detalle: { id: d.id, nombre: d.nombre } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    // Formatear listas: normaliza números pegados y (opcional) los guarda como contactos
    server.post(
        '/crm/api/difusiones/formatear',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const lineas = String(d.texto ?? '').split(/[\n,;]+/).map((l) => l.trim()).filter(Boolean).slice(0, 5000)
                const validos = []
                const invalidos = []
                const vistos = new Set()
                for (const l of lineas) {
                    const n = d.pais === 'otro' ? normalizarNumero(l) : normalizarTelefonoAr(l)
                    if (!n) invalidos.push(l)
                    else if (!vistos.has(n)) {
                        vistos.add(n)
                        validos.push(n)
                    }
                }
                let creados = 0
                let actualizados = 0
                if (d.guardar) {
                    if (usuario.rol !== 'admin') return json(res, { error: 'Solo un administrador puede importar contactos.' }, 403)
                    sincronizarContactos()
                    const etiquetas = normalizarEtiquetas(d.etiqueta)
                    for (const n of validos) {
                        const c = obtenerContacto(n)
                        if (c) {
                            actualizarContacto(n, { etiquetas: [...c.etiquetas, ...etiquetas], ...(d.optIn ? { optIn: true } : {}) })
                            actualizados++
                        } else if (crearContacto({ numero: n, etiquetas, optIn: !!d.optIn, origen: 'importado' }).contacto) creados++
                    }
                    registrarEvento(usuario, 'lista_importada', { detalle: { creados, actualizados, optIn: !!d.optIn } })
                }
                json(res, { validos, invalidos: invalidos.slice(0, 200), creados, actualizados })
            },
            { accion: true }
        )
    )
}
