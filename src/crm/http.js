/* ================================================================== */
/*  Utilidades HTTP compartidas por todas las rutas del CRM            */
/* ================================================================== */
import { usuarioActual } from './auth.js'
import { db, ahora } from './db.js'

export function json(res, datos, codigo = 200) {
    res.statusCode = codigo
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.end(JSON.stringify(datos))
}
export const parametro = (req, nombre) => new URL(req.url, 'http://localhost').searchParams.get(nombre)
export const cuerpo = (req) => (req.body && typeof req.body === 'object' ? req.body : {})
export const ipDe = (req) => req.socket?.remoteAddress ?? ''
export const esLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ipDe(req))
export const texto = (v, max) => String(v ?? '').trim().slice(0, max)
export const numeroValido = (v, { min = 0, max = 1e12 } = {}) => {
    const n = Number(String(v ?? '').replace(',', '.'))
    return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : null
}

/** Rechaza pedidos que vengan de otra página web (el servidor del bot tiene CORS abierto). */
export function mismoOrigen(req) {
    const sitio = req.headers['sec-fetch-site']
    if (sitio && sitio !== 'same-origin' && sitio !== 'none') return false
    const origen = req.headers.origin
    if (origen) {
        try {
            if (new URL(origen).host !== req.headers.host) return false
        } catch {
            return false
        }
    }
    return true
}

/**
 * Envuelve un manejador.
 *  - accion: exige la cabecera X-CRM (la manda la propia página) y mismo origen.
 *  - sesion: exige usuario logueado; rol: 'admin' para lo que solo puede hacer el administrador.
 */
export function ruta(manejador, { accion = false, sesion = true, rol = null } = {}) {
    return (req, res) => {
        if (!mismoOrigen(req)) return json(res, { error: 'Solicitud no permitida' }, 403)
        if (accion && req.headers['x-crm'] !== '1') return json(res, { error: 'Solicitud no permitida' }, 403)
        let usuario = null
        if (sesion) {
            usuario = usuarioActual(req)
            if (!usuario) return json(res, { error: 'Tu sesión venció. Volvé a ingresar.', sesion: false }, 401)
            if (rol === 'admin' && usuario.rol !== 'admin') {
                return json(res, { error: 'Solo un administrador puede hacer esto.' }, 403)
            }
        }
        Promise.resolve()
            .then(() => manejador(req, res, usuario))
            .catch((e) => {
                console.error('Error en el CRM:', e?.message ?? e)
                if (!res.headersSent) json(res, { error: 'Error interno' }, 500)
            })
    }
}

/** Lee el cuerpo crudo (para subir archivos). Devuelve Buffer o null si supera el límite. */
export function leerCrudo(req, limite) {
    return new Promise((resolver) => {
        const partes = []
        let total = 0
        let cortado = false
        req.on('data', (p) => {
            total += p.length
            if (total > limite) {
                cortado = true
                req.destroy()
                return resolver(null)
            }
            partes.push(p)
        })
        req.on('end', () => !cortado && resolver(Buffer.concat(partes)))
        req.on('error', () => resolver(null))
    })
}

/* ---------- Registro de eventos (auditoría y métricas) ---------- */
export function registrarEvento(usuario, tipo, { numero = null, detalle = null } = {}) {
    db.prepare('INSERT INTO eventos (fecha, usuario_id, usuario, tipo, numero, detalle) VALUES (?, ?, ?, ?, ?, ?)').run(
        ahora(),
        usuario?.id ?? null,
        usuario?.nombre ?? 'Sistema',
        tipo,
        numero,
        detalle === null ? null : JSON.stringify(detalle)
    )
}
