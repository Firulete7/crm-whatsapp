import fs from 'node:fs'
import path from 'node:path'

/* ================================================================== */
/*  1. ALMACENAMIENTO (archivo data/conversaciones.json)               */
/* ================================================================== */
const DIR = path.resolve('data')
const FILE = path.join(DIR, 'conversaciones.json')
const MAX_MENSAJES_POR_CLIENTE = 2000
const MAX_EVENTOS = 300

let db = { clientes: {}, eventos: [] }

function cargar() {
    try {
        fs.mkdirSync(DIR, { recursive: true })
        if (fs.existsSync(FILE)) {
            try {
                db = JSON.parse(fs.readFileSync(FILE, 'utf8'))
            } catch {
                fs.copyFileSync(FILE, FILE + '.backup-' + Date.now())
                console.error('El historial estaba dañado: se guardó una copia y se empieza de cero.')
            }
        }
    } catch (e) {
        console.error('No se pudo preparar la carpeta data:', e.message)
    }
    db.clientes = db.clientes ?? {}
    db.eventos = db.eventos ?? []
}
cargar()

let temporizador = null
function guardarYa() {
    clearTimeout(temporizador)
    try {
        const tmp = FILE + '.tmp'
        fs.writeFileSync(tmp, JSON.stringify(db))
        fs.renameSync(tmp, FILE)
    } catch (e) {
        console.error('No se pudo guardar el historial:', e.message)
    }
}
function guardar() {
    clearTimeout(temporizador)
    temporizador = setTimeout(guardarYa, 300)
}
process.on('exit', guardarYa)
process.on('SIGINT', () => {
    guardarYa()
    process.exit(0)
})
process.on('SIGTERM', () => {
    guardarYa()
    process.exit(0)
})

const ahora = () => new Date().toISOString()

function asegurarCliente(numero, nombre) {
    const id = String(numero)
    let c = db.clientes[id]
    if (!c) {
        c = db.clientes[id] = {
            numero: id,
            nombre: '',
            primerContacto: ahora(),
            ultimoContacto: ahora(),
            estado: 'activo', // activo | pendiente | resuelto
            derivaciones: 0,
            motivo: '',
            pausaHasta: 0,
            mensajes: [],
        }
    }
    if (nombre && !c.nombre) c.nombre = String(nombre).slice(0, 80)
    return c
}

/** rol: 'cliente' | 'bot' | 'humano' | 'sistema'. autor: nombre de quien escribió desde el CRM. */
export function registrarMensaje({ numero, nombre, rol, texto, autor }) {
    const c = asegurarCliente(numero, nombre)
    const fecha = ahora()
    const mensaje = { rol, texto: String(texto ?? '').slice(0, 4000), fecha }
    if (autor) mensaje.autor = String(autor).slice(0, 80)
    c.mensajes.push(mensaje)
    if (c.mensajes.length > MAX_MENSAJES_POR_CLIENTE) {
        c.mensajes.splice(0, c.mensajes.length - MAX_MENSAJES_POR_CLIENTE)
    }
    c.ultimoContacto = fecha
    if (rol === 'cliente' && c.estado === 'resuelto') c.estado = 'activo'
    guardar()
}

export function marcarPendiente(numero, motivo) {
    const c = asegurarCliente(numero)
    c.estado = 'pendiente'
    c.derivaciones += 1
    c.motivo = String(motivo ?? '').slice(0, 300)
    registrarMensaje({ numero, rol: 'sistema', texto: 'Derivado a una persona: ' + c.motivo })
}

export function registrarError(detalle) {
    db.eventos.push({ tipo: 'error', fecha: ahora(), detalle: String(detalle ?? '').slice(0, 300) })
    if (db.eventos.length > MAX_EVENTOS) db.eventos.splice(0, db.eventos.length - MAX_EVENTOS)
    guardar()
}

// Cuántas horas se pausa el bot con un cliente cuando le respondes desde el panel
const PAUSA_BOT_HORAS = 12

export function botPausado(numero) {
    const c = db.clientes[String(numero)]
    return !!c && Number(c.pausaHasta) > Date.now()
}

export function pausarBot(numero, horas = PAUSA_BOT_HORAS) {
    const c = db.clientes[String(numero)]
    if (!c) return
    c.pausaHasta = Date.now() + horas * 60 * 60 * 1000
    guardar()
}

export function reactivarBot(numero) {
    const c = db.clientes[String(numero)]
    if (!c) return
    c.pausaHasta = 0
    guardar()
}

/** El cliente escribió y el bot no va a responder (está pausado): queda como pendiente. */
export function esperarRespuesta(numero, motivo) {
    const c = db.clientes[String(numero)]
    if (!c || c.estado === 'pendiente') return
    c.estado = 'pendiente'
    c.motivo = String(motivo ?? '').slice(0, 300)
    guardar()
}

/* ---------- Acceso para el CRM (src/crm) ---------- */

/** Todas las conversaciones (solo lectura: no modificar lo que devuelve). */
export function obtenerClientes() {
    return Object.values(db.clientes)
}

export function obtenerCliente(numero) {
    return db.clientes[String(numero)] ?? null
}

/** estado: 'activo' (abierta) | 'pendiente' | 'resuelto' (cerrada) */
export function cambiarEstado(numero, estado, autor) {
    const c = db.clientes[String(numero)]
    if (!c || !['activo', 'pendiente', 'resuelto'].includes(estado)) return false
    if (c.estado === estado) return true
    c.estado = estado
    if (estado === 'resuelto') c.pausaHasta = 0 // al cerrar, el bot vuelve a responder
    const nombres = { activo: 'Abierta', pendiente: 'Pendiente', resuelto: 'Cerrada' }
    registrarMensaje({ numero, rol: 'sistema', texto: 'Marcada como ' + nombres[estado] + (autor ? ' por ' + autor : '') })
    return true
}

/** Borra la conversación entera (se usa al eliminar un contacto desde el CRM). */
export function eliminarCliente(numero) {
    const id = String(numero)
    if (!db.clientes[id]) return false
    delete db.clientes[id]
    guardar()
    return true
}

/* ================================================================== */
/*  2. RUTAS: el panel viejo se reemplazó por el CRM (/crm).           */
/*  La pantalla de conexión de WhatsApp sigue en /panel/conexion.      */
/* ================================================================== */
export function montarPanel(server) {
    server.get('/panel', (req, res) => {
        res.statusCode = 302
        res.setHeader('Location', '/crm')
        res.end()
    })
}
