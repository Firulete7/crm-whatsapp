/* ================================================================== */
/*  Reglas automáticas, flujos, configuración, API y registro de cambios */
/* ================================================================== */
import crypto from 'node:crypto'
import { db, ahora, leerAjuste, guardarAjuste } from '../db.js'
import { json, parametro, cuerpo, ruta, texto, registrarEvento } from '../http.js'
import { ETAPAS, normalizarEtiquetas, crearContacto, obtenerContacto, actualizarContacto, sincronizarContactos } from '../datos.js'
import { AJUSTES_GENERALES, ajustesGenerales, dentroDeHorario } from '../motor.js'
import { secretoWebhook, dispararWebhook } from '../webhooks.js'
import { estadoWhatsapp } from '../../conexion.js'
import { normalizarTelefonoAr } from './landings.js'

const palabrasDe = (v) =>
    (Array.isArray(v) ? v : String(v ?? '').split(','))
        .map((p) => texto(p, 60))
        .filter(Boolean)
        .slice(0, 30)

/* ---------- Reglas ---------- */
const filaRegla = (r) => ({ id: r.id, nombre: r.nombre, palabras: JSON.parse(r.palabras), coincidencia: r.coincidencia, respuesta: r.respuesta, etiqueta: r.etiqueta, derivar: !!r.derivar, activa: !!r.activa, usos: r.usos })

/* ---------- Flujos ---------- */
const TIPOS_PASO = ['mensaje', 'pregunta', 'etiqueta', 'etapa', 'derivar', 'fin']

function limpiarPasos(pasos) {
    if (!Array.isArray(pasos)) return { error: 'Pasos inválidos.' }
    const limpios = []
    for (const [i, p] of pasos.slice(0, 40).entries()) {
        const n = i + 1
        if (!TIPOS_PASO.includes(p?.tipo)) return { error: 'Paso ' + n + ': tipo desconocido.' }
        if (p.tipo === 'mensaje') {
            if (!texto(p.texto, 1500)) return { error: 'Paso ' + n + ': escribí el mensaje.' }
            limpios.push({ tipo: 'mensaje', texto: texto(p.texto, 1500) })
        } else if (p.tipo === 'pregunta') {
            const opciones = (Array.isArray(p.opciones) ? p.opciones : [])
                .map((o) => ({ texto: texto(o?.texto, 60), ir: o?.ir === 'fin' || o?.ir === 'siguiente' ? o.ir : Number(o?.ir) >= 1 ? Math.round(Number(o.ir)) : 'siguiente' }))
                .filter((o) => o.texto)
                .slice(0, 9)
            if (!texto(p.texto, 1000) || opciones.length < 2) return { error: 'Paso ' + n + ': la pregunta necesita texto y al menos 2 opciones.' }
            limpios.push({ tipo: 'pregunta', texto: texto(p.texto, 1000), opciones })
        } else if (p.tipo === 'etiqueta') {
            if (!normalizarEtiquetas(p.etiqueta).length) return { error: 'Paso ' + n + ': escribí la etiqueta.' }
            limpios.push({ tipo: 'etiqueta', etiqueta: normalizarEtiquetas(p.etiqueta)[0] })
        } else if (p.tipo === 'etapa') {
            if (!ETAPAS.includes(p.etapa)) return { error: 'Paso ' + n + ': elegí la etapa.' }
            limpios.push({ tipo: 'etapa', etapa: p.etapa })
        } else if (p.tipo === 'derivar') limpios.push({ tipo: 'derivar', texto: texto(p.texto, 1000) })
        else limpios.push({ tipo: 'fin' })
    }
    for (const [i, p] of limpios.entries()) {
        for (const o of p.opciones ?? []) {
            if (typeof o.ir === 'number' && o.ir > limpios.length) return { error: 'Paso ' + (i + 1) + ': la opción "' + o.texto + '" va a un paso que no existe.' }
        }
    }
    if (!limpios.length) return { error: 'Agregá al menos un paso.' }
    return { pasos: limpios }
}
const filaFlujo = (f) => ({ id: f.id, nombre: f.nombre, disparador: f.disparador, palabras: JSON.parse(f.palabras), pasos: JSON.parse(f.pasos), activo: !!f.activo, usos: f.usos, actualizado: f.actualizado })

/* ---------- Ajustes ---------- */
const HORA_OK = /^([01]\d|2[0-3]):[0-5]\d$/
const COLOR_OK = /^#[0-9a-fA-F]{6}$/

function validarAjustes(d) {
    const a = { ...AJUSTES_GENERALES }
    a.nombre = texto(d.nombre, 60) || AJUSTES_GENERALES.nombre
    a.colorPrimario = COLOR_OK.test(d.colorPrimario ?? '') ? d.colorPrimario : AJUSTES_GENERALES.colorPrimario
    a.whatsappNumero = String(d.whatsappNumero ?? '').replace(/\D/g, '').slice(0, 15)
    const h = d.horario ?? {}
    let zona = texto(h.zona, 60) || AJUSTES_GENERALES.horario.zona
    try {
        new Intl.DateTimeFormat('es', { timeZone: zona })
    } catch {
        return { error: 'Zona horaria inválida.' }
    }
    const dias = []
    for (let i = 0; i < 7; i++) {
        const x = h.dias?.[i] ?? {}
        if (x.abierto && (!HORA_OK.test(x.desde ?? '') || !HORA_OK.test(x.hasta ?? ''))) return { error: 'Revisá los horarios (formato 09:00).' }
        dias.push({ abierto: !!x.abierto, desde: HORA_OK.test(x.desde ?? '') ? x.desde : '09:00', hasta: HORA_OK.test(x.hasta ?? '') ? x.hasta : '18:00' })
    }
    a.horario = { activo: !!h.activo, zona, dias, mensajeFuera: texto(h.mensajeFuera, 600), responderFuera: !!h.responderFuera }
    a.optInAuto = !!d.optInAuto
    a.etiquetaOptIn = normalizarEtiquetas(d.etiquetaOptIn)[0] ?? ''
    a.playbook = { activo: !!d.playbook?.activo }
    for (const e of ['contactado', 'calificado', 'ganado', 'perdido']) a.playbook[e] = texto(d.playbook?.[e], 1000)
    const url = texto(d.webhookUrl, 300)
    if (url && !/^https?:\/\/[^\s]+$/i.test(url)) return { error: 'La URL del webhook tiene que empezar con http:// o https://' }
    a.webhookUrl = url
    return { ajustes: a }
}

/* ---------- API pública (para conectar formularios externos, Zapier, etc.) ---------- */
const hashClave = (k) => crypto.createHash('sha256').update(k).digest('hex')
function claveApiValida(req) {
    const guardada = leerAjuste('api_clave_hash', '')
    const cab = String(req.headers.authorization ?? '')
    if (!guardada || !cab.startsWith('Bearer ')) return false
    const a = Buffer.from(hashClave(cab.slice(7).trim()))
    const b = Buffer.from(guardada)
    return a.length === b.length && crypto.timingSafeEqual(a, b)
}

/* ================================================================== */
export function montarAutomatizacion(server) {
    /* ----- Reglas ----- */
    server.get('/crm/api/reglas', ruta((req, res) => json(res, { reglas: db.prepare('SELECT * FROM reglas ORDER BY id').all().map(filaRegla) })))
    server.post(
        '/crm/api/reglas',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const nombre = texto(d.nombre, 60)
                const palabras = palabrasDe(d.palabras)
                const respuesta = texto(d.respuesta, 1500)
                if (!nombre || !palabras.length || !respuesta) return json(res, { error: 'Completá nombre, palabras clave y respuesta.' }, 400)
                const datos = [nombre, JSON.stringify(palabras), d.coincidencia === 'exacta' ? 'exacta' : 'contiene', respuesta, normalizarEtiquetas(d.etiqueta)[0] ?? '', d.derivar ? 1 : 0, d.activa === false ? 0 : 1]
                if (d.id) {
                    if (!db.prepare('UPDATE reglas SET nombre = ?, palabras = ?, coincidencia = ?, respuesta = ?, etiqueta = ?, derivar = ?, activa = ? WHERE id = ?').run(...datos, Number(d.id)).changes) return json(res, { error: 'Esa regla ya no existe.' }, 404)
                } else db.prepare('INSERT INTO reglas (nombre, palabras, coincidencia, respuesta, etiqueta, derivar, activa, creado) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(...datos, ahora())
                registrarEvento(usuario, d.id ? 'regla_editada' : 'regla_creada', { detalle: { nombre } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.post(
        '/crm/api/reglas/eliminar',
        ruta(
            (req, res, usuario) => {
                if (!db.prepare('DELETE FROM reglas WHERE id = ?').run(Number(parametro(req, 'id'))).changes) return json(res, { error: 'Esa regla no existe.' }, 404)
                registrarEvento(usuario, 'regla_eliminada')
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Flujos ----- */
    server.get('/crm/api/flujos', ruta((req, res) => json(res, { flujos: db.prepare('SELECT * FROM flujos ORDER BY id').all().map(filaFlujo), etapas: ETAPAS })))
    server.post(
        '/crm/api/flujos',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const nombre = texto(d.nombre, 60)
                if (!nombre) return json(res, { error: 'Poné un nombre al flujo.' }, 400)
                const disparador = d.disparador === 'primer_mensaje' ? 'primer_mensaje' : 'palabra'
                const palabras = palabrasDe(d.palabras)
                if (disparador === 'palabra' && !palabras.length) return json(res, { error: 'Escribí al menos una palabra clave que active el flujo.' }, 400)
                const p = limpiarPasos(d.pasos)
                if (p.error) return json(res, p, 400)
                if (d.activo && disparador === 'primer_mensaje' && db.prepare("SELECT 1 FROM flujos WHERE activo = 1 AND disparador = 'primer_mensaje' AND id != ?").get(Number(d.id) || 0)) {
                    return json(res, { error: 'Ya hay otro flujo activo para el primer mensaje. Desactivalo antes.' }, 400)
                }
                const datos = [nombre, disparador, JSON.stringify(palabras), JSON.stringify(p.pasos), d.activo ? 1 : 0, ahora()]
                if (d.id) {
                    if (!db.prepare('UPDATE flujos SET nombre = ?, disparador = ?, palabras = ?, pasos = ?, activo = ?, actualizado = ? WHERE id = ?').run(...datos, Number(d.id)).changes) return json(res, { error: 'Ese flujo ya no existe.' }, 404)
                    db.prepare('DELETE FROM flujo_estado WHERE flujo_id = ?').run(Number(d.id)) // quien estaba a mitad del flujo viejo, sale
                } else db.prepare('INSERT INTO flujos (nombre, disparador, palabras, pasos, activo, actualizado, creado) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...datos, ahora())
                registrarEvento(usuario, d.id ? 'flujo_editado' : 'flujo_creado', { detalle: { nombre } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.post(
        '/crm/api/flujos/eliminar',
        ruta(
            (req, res, usuario) => {
                if (!db.prepare('DELETE FROM flujos WHERE id = ?').run(Number(parametro(req, 'id'))).changes) return json(res, { error: 'Ese flujo no existe.' }, 404)
                registrarEvento(usuario, 'flujo_eliminado')
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Configuración ----- */
    server.get(
        '/crm/api/ajustes',
        ruta((req, res, usuario) => {
            const a = ajustesGenerales()
            const base = { nombre: a.nombre, colorPrimario: a.colorPrimario }
            if (usuario.rol !== 'admin') return json(res, { ajustes: base })
            json(res, {
                ajustes: a,
                dentroDeHorario: dentroDeHorario(a.horario),
                whatsapp: estadoWhatsapp(),
                apiConfigurada: !!leerAjuste('api_clave_hash', ''),
                webhookSecreto: secretoWebhook(),
            })
        })
    )
    server.post(
        '/crm/api/ajustes',
        ruta(
            (req, res, usuario) => {
                const v = validarAjustes(cuerpo(req))
                if (v.error) return json(res, v, 400)
                guardarAjuste('general', v.ajustes)
                registrarEvento(usuario, 'ajustes_guardados')
                json(res, { ok: true, ajustes: v.ajustes })
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.post(
        '/crm/api/ajustes/api-clave',
        ruta(
            (req, res, usuario) => {
                if (cuerpo(req).quitar) {
                    guardarAjuste('api_clave_hash', '')
                    registrarEvento(usuario, 'api_clave_quitada')
                    return json(res, { ok: true })
                }
                const clave = 'crm_' + crypto.randomBytes(24).toString('base64url')
                guardarAjuste('api_clave_hash', hashClave(clave))
                registrarEvento(usuario, 'api_clave_generada')
                json(res, { ok: true, clave }) // se muestra una sola vez
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.post(
        '/crm/api/ajustes/probar-webhook',
        ruta(
            (req, res) => {
                if (!ajustesGenerales().webhookUrl) return json(res, { error: 'Guardá primero una URL de webhook.' }, 400)
                dispararWebhook('prueba', { mensaje: 'Webhook de prueba del CRM' })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Registro de cambios ----- */
    server.get(
        '/crm/api/eventos',
        ruta(
            (req, res) => {
                const filas = db.prepare("SELECT * FROM eventos WHERE tipo NOT IN ('fuera_horario') ORDER BY id DESC LIMIT 400").all()
                json(res, { eventos: filas.map((e) => ({ ...e, detalle: e.detalle ? JSON.parse(e.detalle) : null })) })
            },
            { rol: 'admin' }
        )
    )

    /* ----- API pública v1 ----- */
    // POST /api/v1/contactos  { nombre, telefono, email, etiquetas, notas }  con  Authorization: Bearer <clave>
    server.post('/api/v1/contactos', (req, res) => {
        if (!claveApiValida(req)) return json(res, { error: 'Clave de API inválida.' }, 401)
        const d = cuerpo(req)
        const numero = normalizarTelefonoAr(d.telefono ?? d.numero)
        if (!numero) return json(res, { error: 'Teléfono inválido.' }, 400)
        sincronizarContactos()
        const existente = obtenerContacto(numero)
        if (existente) {
            actualizarContacto(numero, { etiquetas: [...existente.etiquetas, ...normalizarEtiquetas(d.etiquetas)], ...(d.email && !existente.email ? { email: d.email } : {}) })
            return json(res, { ok: true, creado: false, numero })
        }
        crearContacto({ numero, nombre: d.nombre, email: d.email, etiquetas: d.etiquetas, notas: d.notas, optIn: !!d.optIn, origen: 'api' })
        registrarEvento(null, 'contacto_api', { numero })
        json(res, { ok: true, creado: true, numero })
    })
}
