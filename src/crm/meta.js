/* ================================================================== */
/*  Meta: Pixel + Conversions API (CAPI) por landing.                   */
/*  - El token se guarda en la base y nunca se manda al navegador.      */
/*  - Cada evento queda en capi_eventos (historial visible en el CRM).  */
/*  - Los datos personales (teléfono, email) se envían con hash SHA-256 */
/*    como pide Meta.                                                   */
/* ================================================================== */
import crypto from 'node:crypto'
import { db, ahora } from './db.js'
import { obtenerContacto, actualizarContacto, normalizarEtiquetas } from './datos.js'
import { registrarEvento } from './http.js'
import { dispararWebhook } from './webhooks.js'

const GRAPH = 'https://graph.facebook.com/v21.0/'
export const META_INICIAL = {
    token: '',
    testCode: '',
    activo: false,
    objetivo: 'ventas', // ventas: solo la primera compra · valor: cada compra con su monto
    moneda: 'ARS',
    eventoRegistro: 'Lead', // Lead | CompleteRegistration
    mensaje: 'Hola! Quiero más información.',
    // Qué eventos manda el servidor (Conversions API)
    eventos: { PageView: true, Lead: true, InitiateCheckout: true, Purchase: true },
}
export const EVENTOS = ['PageView', 'Lead', 'InitiateCheckout', 'Purchase']

export function metaDe(landing) {
    let m = {}
    try {
        m = JSON.parse(landing?.meta || '{}')
    } catch {}
    return { ...META_INICIAL, ...m, eventos: { ...META_INICIAL.eventos, ...(m.eventos || {}) } }
}
const tipoEvento = (evento) => (evento === 'CompleteRegistration' ? 'Lead' : evento)

/** Lo que se puede mostrar en el navegador (sin el token). */
export function metaPublica(landing) {
    const m = metaDe(landing)
    const { token, ...resto } = m
    return { ...resto, tokenGuardado: !!token, tokenFinal: token ? token.slice(-4) : '' }
}

const sha = (v) => crypto.createHash('sha256').update(String(v).trim().toLowerCase()).digest('hex')
/** Nombre y apellido normalizados como pide Meta (minúsculas, sin signos). */
function partesNombre(nombre) {
    const limpio = String(nombre ?? '')
        .toLowerCase()
        .replace(/[^\p{L}\s]/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
    return { fn: limpio[0] || '', ln: limpio.length > 1 ? limpio[limpio.length - 1] : '' }
}
export const nuevoEventId = () => crypto.randomUUID()

async function llamarGraph(url, { token, body, metodo = 'POST' }) {
    const r = await fetch(url, {
        method: metodo,
        headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000),
    })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j?.error?.message || 'Meta respondió ' + r.status)
    return j
}

/** Comprueba que el Pixel exista y que el token tenga acceso. */
export async function validarConexion(pixelId, token) {
    if (!/^\d{5,20}$/.test(pixelId || '')) return { ok: false, error: 'Cargá un Pixel ID válido (solo números).' }
    if (!token) return { ok: false, error: 'Cargá el token de la Conversions API.' }
    try {
        const j = await llamarGraph(GRAPH + pixelId + '?fields=id,name', { token, metodo: 'GET' })
        return { ok: true, nombre: j.name || j.id }
    } catch (e) {
        return { ok: false, error: String(e.message || e) }
    }
}

function registrarCapi(landingId, evento, eventId, numero, valor, estado, detalle) {
    db.prepare('INSERT INTO capi_eventos (fecha, landing_id, evento, event_id, numero, valor, estado, detalle) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        ahora(),
        landingId,
        evento,
        eventId,
        numero ?? null,
        valor ?? null,
        estado,
        detalle ? String(detalle).slice(0, 500) : null
    )
}

/**
 * Envía un evento a la Conversions API de la landing (si está configurada y activa).
 * No lanza errores: el resultado queda en el historial.
 */
export async function enviarEvento(landing, { evento, eventId = nuevoEventId(), numero, email, nombre, valor, clic, url, ip, ua }) {
    const m = metaDe(landing)
    if (!/^\d{5,20}$/.test(landing.pixel_id || '') || !m.token || !m.activo) {
        // Las visitas sin CAPI no se anotan: llenarían el historial
        if (evento !== 'PageView') registrarCapi(landing.id, evento, eventId, numero, valor, 'omitido', 'La Conversions API no está activa en esta landing.')
        return { ok: false, omitido: true }
    }
    if (!m.eventos[tipoEvento(evento)]) {
        if (evento !== 'PageView') registrarCapi(landing.id, evento, eventId, numero, valor, 'omitido', 'Este evento está desactivado en la pestaña Meta.')
        return { ok: false, omitido: true }
    }
    // Datos para que Meta reconozca a la persona (todo con hash): mejora la "calidad de coincidencia"
    const c = numero ? obtenerContacto(numero) : null
    const telefono = String(numero ?? '').replace(/\D/g, '')
    const correo = email || c?.email || ''
    const { fn, ln } = partesNombre(nombre || c?.nombre)
    const user = {
        ...(telefono.length >= 8 ? { ph: [sha(telefono)], external_id: [sha(telefono)] } : {}),
        ...(telefono.startsWith('54') ? { country: [sha('ar')] } : {}),
        ...(correo ? { em: [sha(correo)] } : {}),
        ...(fn ? { fn: [sha(fn)] } : {}),
        ...(ln ? { ln: [sha(ln)] } : {}),
        ...(clic?.fbc || '' ? { fbc: clic.fbc } : {}),
        ...(clic?.fbp || '' ? { fbp: clic.fbp } : {}),
        ...((ip || clic?.ip) ? { client_ip_address: ip || clic.ip } : {}),
        ...((ua || clic?.ua) ? { client_user_agent: ua || clic.ua } : {}),
    }
    const dato = {
        event_name: evento,
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId,
        action_source: 'website',
        event_source_url: url || clic?.origen_url || undefined,
        user_data: user,
        ...(valor !== undefined && valor !== null ? { custom_data: { value: Number(valor), currency: m.moneda } } : {}),
    }
    try {
        const j = await llamarGraph(GRAPH + landing.pixel_id + '/events', { token: m.token, body: { data: [dato], ...(m.testCode ? { test_event_code: m.testCode } : {}) } })
        registrarCapi(landing.id, evento, eventId, numero, valor, 'enviado', (m.testCode ? 'Prueba (' + m.testCode + ') · ' : '') + 'Meta recibió ' + (j.events_received ?? '?') + ' evento(s)')
        return { ok: true }
    } catch (e) {
        registrarCapi(landing.id, evento, eventId, numero, valor, 'error', e.message || e)
        return { ok: false, error: e.message }
    }
}

/* ---------- Enlace para el anuncio: clic → WhatsApp con código ---------- */
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export function nuevoCodigo() {
    let c = ''
    const b = crypto.randomBytes(6)
    for (const x of b) c += LETRAS[x % LETRAS.length]
    return db.prepare('SELECT 1 FROM landing_clics WHERE codigo = ?').get(c) ? nuevoCodigo() : c
}
export const MARCA_CODIGO = (c) => '[#' + c + ']'
const RE_CODIGO = /\[#([A-Z0-9]{6})\]/

/** Saca el código del anuncio del texto, para que la IA no lo vea. */
export const quitarCodigo = (texto) => String(texto ?? '').replace(RE_CODIGO, '').trim()

/**
 * Si el mensaje trae el código de un clic de anuncio, asocia la conversación a esa landing
 * y avisa a Meta el registro (Lead / CompleteRegistration). Devuelve la landing o null.
 */
export function procesarCodigoAnuncio(numero, texto) {
    const m = RE_CODIGO.exec(String(texto ?? ''))
    if (!m) return null
    const clic = db.prepare("SELECT * FROM landing_clics WHERE codigo = ? AND tipo = 'clic'").get(m[1])
    if (!clic || clic.usado) return null
    const landing = db.prepare('SELECT * FROM landings WHERE id = ?').get(clic.landing_id)
    if (!landing) return null
    db.prepare('UPDATE landing_clics SET usado = ?, numero = ? WHERE codigo = ?').run(ahora(), numero, clic.codigo)
    const c = obtenerContacto(numero)
    if (c) {
        actualizarContacto(numero, { etiquetas: [...c.etiquetas, ...normalizarEtiquetas(landing.slug)] })
        if (!c.landingId) db.prepare("UPDATE contactos SET landing_id = ?, origen = CASE WHEN origen = 'whatsapp' THEN 'landing' ELSE origen END WHERE numero = ?").run(landing.id, numero)
    }
    registrarEvento(null, 'lead_landing', { numero, detalle: { landing: landing.nombre, via: 'anuncio' } })
    dispararWebhook('lead.nuevo', { numero, landing: landing.nombre, via: 'anuncio' })
    enviarEvento(landing, { evento: metaDe(landing).eventoRegistro, numero, clic }).catch(() => {})
    return landing
}

function landingDelContacto(numero) {
    const c = obtenerContacto(numero)
    if (!c?.landingId) return {}
    return { c, landing: db.prepare('SELECT * FROM landings WHERE id = ?').get(c.landingId) }
}
const ultimoClic = (numero) => db.prepare('SELECT * FROM landing_clics WHERE numero = ? ORDER BY fecha DESC LIMIT 1').get(numero)

/** Al cargar una venta (comprobante por verificar): "Iniciar pago" a Meta. */
export function avisarInicioPago(numero, valor) {
    const { c, landing } = landingDelContacto(numero)
    if (!landing) return
    enviarEvento(landing, { evento: 'InitiateCheckout', numero, email: c.email, valor, clic: ultimoClic(numero) }).catch(() => {})
}

/** Visita a la página o clic al enlace del anuncio: PageView desde el servidor (una por persona cada 30 min). */
const visitasRecientes = new Map()
export function avisarVisita(landing, { eventId, ip, ua, fbc, fbp, url }) {
    const clave = landing.id + '|' + ip + '|' + ua
    const ahoraMs = Date.now()
    if (ahoraMs - (visitasRecientes.get(clave) ?? 0) < 30 * 60 * 1000) return
    visitasRecientes.set(clave, ahoraMs)
    if (visitasRecientes.size > 20000) visitasRecientes.clear()
    enviarEvento(landing, { evento: 'PageView', eventId, ip, ua, clic: { fbc, fbp }, url }).catch(() => {})
}

/** Al confirmar una venta: avisa la compra a Meta si el contacto vino de una landing con CAPI. */
export function avisarCompra(numero, valor) {
    const { c, landing } = landingDelContacto(numero)
    if (!landing) return
    const m = metaDe(landing)
    if (m.objetivo === 'ventas') {
        const previas = db.prepare("SELECT COUNT(*) AS n FROM capi_eventos WHERE landing_id = ? AND numero = ? AND evento = 'Purchase' AND estado = 'enviado'").get(landing.id, numero).n
        if (previas) return // solo la primera compra cuenta como "nueva venta"
    }
    enviarEvento(landing, { evento: 'Purchase', numero, email: c.email, valor, clic: ultimoClic(numero) }).catch(() => {})
}

/** Cookies del pedido (para _fbp / _fbc del Pixel). */
export function cookies(req) {
    const out = {}
    for (const p of String(req.headers.cookie ?? '').split(';')) {
        const i = p.indexOf('=')
        if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim())
    }
    return out
}
/** fbc a partir del fbclid del anuncio, como lo arma el Pixel. */
export function fbcDe(req, url) {
    const ck = cookies(req)
    if (ck._fbc) return ck._fbc.slice(0, 300)
    const fbclid = url.searchParams.get('fbclid')
    return fbclid ? ('fb.1.' + Date.now() + '.' + fbclid).slice(0, 300) : ''
}
