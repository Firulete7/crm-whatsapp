/* ================================================================== */
/*  Usuarios, contraseñas y sesiones del CRM                           */
/* ================================================================== */
import crypto from 'node:crypto'
import { db, ahora } from './db.js'

const COOKIE = 'crm_sesion'
const DURACION_SESION_MS = 30 * 24 * 60 * 60 * 1000 // 30 días
export const CLAVE_MINIMA = 8

/* ---------- Contraseñas (scrypt con sal) ---------- */
export function hashClave(clave) {
    const sal = crypto.randomBytes(16)
    const derivada = crypto.scryptSync(String(clave), sal, 64)
    return 'scrypt$' + sal.toString('base64') + '$' + derivada.toString('base64')
}

function claveCorrecta(clave, guardada) {
    const [tipo, salB64, hashB64] = String(guardada).split('$')
    if (tipo !== 'scrypt' || !salB64 || !hashB64) return false
    const esperado = Buffer.from(hashB64, 'base64')
    const derivada = crypto.scryptSync(String(clave), Buffer.from(salB64, 'base64'), esperado.length)
    return crypto.timingSafeEqual(derivada, esperado)
}

// Para que un email inexistente tarde lo mismo que uno real
const HASH_FALSO = hashClave(crypto.randomBytes(16).toString('hex'))

/* ---------- Usuarios ---------- */
export const hayUsuarios = () => db.prepare('SELECT COUNT(*) AS n FROM usuarios').get().n > 0

export function crearUsuario({ nombre, email, clave, rol }) {
    const r = db
        .prepare('INSERT INTO usuarios (nombre, email, clave, rol, creado) VALUES (?, ?, ?, ?, ?)')
        .run(nombre, email, hashClave(clave), rol, ahora())
    return Number(r.lastInsertRowid)
}

export function usuarioPublico(u) {
    if (!u) return null
    return { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, activo: !!u.activo, ultimoAcceso: u.ultimo_acceso }
}

/* ---------- Límite de intentos de ingreso ---------- */
const intentos = new Map() // clave -> { n, desde }
const VENTANA_MS = 15 * 60 * 1000
const MAX_INTENTOS = 8

function bloqueado(clave) {
    const r = intentos.get(clave)
    if (!r) return false
    if (Date.now() - r.desde > VENTANA_MS) {
        intentos.delete(clave)
        return false
    }
    return r.n >= MAX_INTENTOS
}
function sumarIntento(clave) {
    const r = intentos.get(clave)
    if (!r || Date.now() - r.desde > VENTANA_MS) intentos.set(clave, { n: 1, desde: Date.now() })
    else r.n++
}

/** Devuelve { usuario } o { error }. */
export function ingresar(email, clave, ip) {
    const claveLimite = String(ip) + '|' + String(email).toLowerCase()
    if (bloqueado(claveLimite) || bloqueado(String(ip))) {
        return { error: 'Demasiados intentos. Esperá 15 minutos y probá de nuevo.' }
    }
    const u = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(String(email).trim())
    const ok = claveCorrecta(clave, u ? u.clave : HASH_FALSO)
    if (!u || !ok) {
        sumarIntento(claveLimite)
        sumarIntento(String(ip))
        return { error: 'Email o contraseña incorrectos.' }
    }
    if (!u.activo) return { error: 'Tu usuario está desactivado. Pedile al administrador que lo active.' }
    intentos.delete(claveLimite)
    db.prepare('UPDATE usuarios SET ultimo_acceso = ? WHERE id = ?').run(ahora(), u.id)
    return { usuario: u }
}

export function verificarClave(usuarioId, clave) {
    const u = db.prepare('SELECT clave FROM usuarios WHERE id = ?').get(usuarioId)
    return !!u && claveCorrecta(clave, u.clave)
}

export function cambiarClave(usuarioId, nueva, { cerrarOtrasSesiones = true } = {}) {
    db.prepare('UPDATE usuarios SET clave = ? WHERE id = ?').run(hashClave(nueva), usuarioId)
    if (cerrarOtrasSesiones) db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(usuarioId)
}

/* ---------- Sesiones (cookie) ---------- */
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex')

function leerCookie(req, nombre) {
    const cab = String(req.headers.cookie ?? '')
    for (const parte of cab.split(';')) {
        const i = parte.indexOf('=')
        if (i > -1 && parte.slice(0, i).trim() === nombre) return decodeURIComponent(parte.slice(i + 1).trim())
    }
    return null
}

const esHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.socket?.encrypted

export function abrirSesion(req, res, usuarioId) {
    const token = crypto.randomBytes(32).toString('base64url')
    db.prepare('DELETE FROM sesiones WHERE vence < ?').run(Date.now())
    db.prepare('INSERT INTO sesiones (token_hash, usuario_id, vence) VALUES (?, ?, ?)').run(
        hashToken(token),
        usuarioId,
        Date.now() + DURACION_SESION_MS
    )
    const partes = [
        COOKIE + '=' + token,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        'Max-Age=' + Math.floor(DURACION_SESION_MS / 1000),
    ]
    if (esHttps(req)) partes.push('Secure')
    res.setHeader('Set-Cookie', partes.join('; '))
}

export function cerrarSesion(req, res) {
    const token = leerCookie(req, COOKIE)
    if (token) db.prepare('DELETE FROM sesiones WHERE token_hash = ?').run(hashToken(token))
    res.setHeader('Set-Cookie', COOKIE + '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
}

/** Usuario de la sesión actual (activo), o null. */
export function usuarioActual(req) {
    const token = leerCookie(req, COOKIE)
    if (!token) return null
    const fila = db
        .prepare(
            `SELECT u.* FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id
             WHERE s.token_hash = ? AND s.vence > ? AND u.activo = 1`
        )
        .get(hashToken(token), Date.now())
    return fila ?? null
}
