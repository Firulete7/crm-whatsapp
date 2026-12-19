/* ================================================================== */
/*  Contactos, bandeja de entrada y respuestas rápidas                  */
/* ================================================================== */
import { db, ahora, transaccion } from './db.js'
import { obtenerClientes, obtenerCliente } from '../panel.js'

export const ETAPAS = ['nuevo', 'contactado', 'calificado', 'ganado', 'perdido']

/* ---------- Normalización ---------- */
export function normalizarNumero(valor) {
    const n = String(valor ?? '').replace(/\D/g, '')
    return n.length >= 8 && n.length <= 15 ? n : null
}

export function normalizarEtiquetas(valor) {
    const lista = Array.isArray(valor) ? valor : String(valor ?? '').split(/[,;|]/)
    const limpias = lista.map((t) => String(t).trim().toLowerCase().slice(0, 30)).filter(Boolean)
    return [...new Set(limpias)].slice(0, 20)
}

const texto = (v, max) => String(v ?? '').trim().slice(0, max)

/* ---------- Contactos ---------- */
function filaAContacto(f) {
    return {
        numero: f.numero,
        nombre: f.nombre,
        etapa: f.etapa,
        etiquetas: JSON.parse(f.etiquetas || '[]'),
        vip: !!f.vip,
        notas: f.notas,
        origen: f.origen,
        optIn: !!f.opt_in,
        email: f.email ?? '',
        landingId: f.landing_id ?? null,
        creado: f.creado,
        actualizado: f.actualizado,
    }
}

/**
 * Cada persona que le escribe al bot pasa a ser contacto (origen "whatsapp").
 * Se llama antes de cada lectura: es barato y evita tocar el flujo del bot.
 */
export function sincronizarContactos() {
    const existentes = new Set(db.prepare('SELECT numero FROM contactos').all().map((f) => f.numero))
    const nuevos = obtenerClientes().filter((c) => !existentes.has(String(c.numero)))
    if (!nuevos.length) return
    const insertar = db.prepare(
        `INSERT OR IGNORE INTO contactos (numero, nombre, origen, creado, actualizado)
         VALUES (?, ?, 'whatsapp', ?, ?)`
    )
    transaccion(() => {
        for (const c of nuevos) insertar.run(String(c.numero), texto(c.nombre, 80), c.primerContacto ?? ahora(), ahora())
    })
}

export function obtenerContacto(numero) {
    const f = db.prepare('SELECT * FROM contactos WHERE numero = ?').get(String(numero))
    return f ? filaAContacto(f) : null
}

export function listarContactos({ q, etapa, etiqueta, origen, optIn } = {}) {
    sincronizarContactos()
    const conversaciones = new Map(obtenerClientes().map((c) => [String(c.numero), c]))
    let lista = db.prepare('SELECT * FROM contactos ORDER BY actualizado DESC').all().map(filaAContacto)
    if (etapa && ETAPAS.includes(etapa)) lista = lista.filter((c) => c.etapa === etapa)
    if (etiqueta) lista = lista.filter((c) => c.etiquetas.includes(String(etiqueta).toLowerCase()))
    if (origen) lista = lista.filter((c) => c.origen === origen)
    if (optIn) lista = lista.filter((c) => c.optIn)
    if (q) {
        const b = String(q).toLowerCase()
        lista = lista.filter((c) => c.nombre.toLowerCase().includes(b) || c.numero.includes(b.replace(/\D/g, '') || b))
    }
    return lista.map((c) => {
        const conv = conversaciones.get(c.numero)
        return {
            ...c,
            nombre: c.nombre || conv?.nombre || '',
            tieneConversacion: !!conv,
            ultimoContacto: conv?.ultimoContacto ?? null,
        }
    })
}

/** Devuelve { contacto } o { error }. */
export function crearContacto(datos) {
    const numero = normalizarNumero(datos.numero)
    if (!numero) return { error: 'El teléfono tiene que tener entre 8 y 15 números, con código de país (ej: 5491122334455).' }
    sincronizarContactos()
    if (obtenerContacto(numero)) return { error: 'Ya existe un contacto con ese teléfono.' }
    const etapa = ETAPAS.includes(datos.etapa) ? datos.etapa : 'nuevo'
    db.prepare(
        `INSERT INTO contactos (numero, nombre, etapa, etiquetas, vip, notas, origen, opt_in, email, landing_id, creado, actualizado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
        numero,
        texto(datos.nombre, 80),
        etapa,
        JSON.stringify(normalizarEtiquetas(datos.etiquetas)),
        datos.vip ? 1 : 0,
        texto(datos.notas, 2000),
        texto(datos.origen, 30) || 'manual',
        datos.optIn ? 1 : 0,
        texto(datos.email, 120),
        datos.landingId ?? null,
        ahora(),
        ahora()
    )
    return { contacto: obtenerContacto(numero) }
}

/** Cambia solo los campos que vienen. Crea el contacto si es de una conversación sin ficha. */
export function actualizarContacto(numero, cambios) {
    sincronizarContactos()
    const actual = obtenerContacto(numero)
    if (!actual) return { error: 'Ese contacto no existe.' }
    const nuevo = { ...actual }
    if ('nombre' in cambios) nuevo.nombre = texto(cambios.nombre, 80)
    if ('etapa' in cambios) {
        if (!ETAPAS.includes(cambios.etapa)) return { error: 'Etapa desconocida.' }
        nuevo.etapa = cambios.etapa
    }
    if ('etiquetas' in cambios) nuevo.etiquetas = normalizarEtiquetas(cambios.etiquetas)
    if ('vip' in cambios) nuevo.vip = !!cambios.vip
    if ('notas' in cambios) nuevo.notas = texto(cambios.notas, 2000)
    if ('optIn' in cambios) nuevo.optIn = !!cambios.optIn
    if ('email' in cambios) nuevo.email = texto(cambios.email, 120)
    db.prepare(
        'UPDATE contactos SET nombre = ?, etapa = ?, etiquetas = ?, vip = ?, notas = ?, opt_in = ?, email = ?, actualizado = ? WHERE numero = ?'
    ).run(nuevo.nombre, nuevo.etapa, JSON.stringify(nuevo.etiquetas), nuevo.vip ? 1 : 0, nuevo.notas, nuevo.optIn ? 1 : 0, nuevo.email, ahora(), actual.numero)
    return { contacto: obtenerContacto(actual.numero) }
}

export function eliminarContacto(numero) {
    db.prepare('DELETE FROM lecturas WHERE numero = ?').run(String(numero))
    return db.prepare('DELETE FROM contactos WHERE numero = ?').run(String(numero)).changes > 0
}

export function todasLasEtiquetas() {
    const conteo = new Map()
    for (const f of db.prepare('SELECT etiquetas FROM contactos').all()) {
        for (const t of JSON.parse(f.etiquetas || '[]')) conteo.set(t, (conteo.get(t) ?? 0) + 1)
    }
    return [...conteo].sort((a, b) => b[1] - a[1]).map(([nombre, cantidad]) => ({ nombre, cantidad }))
}

/* ---------- CSV ---------- */
function celdaCsv(v) {
    let s = String(v ?? '')
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s // evita fórmulas al abrirlo en Excel
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

export function exportarCsv(filtros) {
    const filas = [['nombre', 'telefono', 'email', 'etapa', 'etiquetas', 'vip', 'opt_in', 'origen', 'notas', 'creado']]
    for (const c of listarContactos(filtros)) {
        filas.push([c.nombre, c.numero, c.email, c.etapa, c.etiquetas.join(', '), c.vip ? 'si' : 'no', c.optIn ? 'si' : 'no', c.origen, c.notas, c.creado])
    }
    return '﻿' + filas.map((f) => f.map(celdaCsv).join(',')).join('\r\n')
}

function parsearCsv(contenido) {
    const s = String(contenido ?? '').replace(/^﻿/, '')
    const primera = s.split(/\r?\n/, 1)[0] ?? ''
    const sep = (primera.match(/;/g)?.length ?? 0) > (primera.match(/,/g)?.length ?? 0) ? ';' : ','
    const filas = []
    let fila = []
    let celda = ''
    let comillas = false
    for (let i = 0; i < s.length; i++) {
        const ch = s[i]
        if (comillas) {
            if (ch === '"' && s[i + 1] === '"') {
                celda += '"'
                i++
            } else if (ch === '"') comillas = false
            else celda += ch
        } else if (ch === '"') comillas = true
        else if (ch === sep) {
            fila.push(celda)
            celda = ''
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && s[i + 1] === '\n') i++
            fila.push(celda)
            filas.push(fila)
            fila = []
            celda = ''
        } else celda += ch
    }
    if (celda || fila.length) {
        fila.push(celda)
        filas.push(fila)
    }
    return filas.filter((f) => f.some((c) => c.trim()))
}

const ALIAS_COLUMNAS = {
    nombre: ['nombre', 'name', 'contacto', 'cliente'],
    numero: ['telefono', 'teléfono', 'numero', 'número', 'phone', 'celular', 'whatsapp', 'tel'],
    etapa: ['etapa', 'stage'],
    etiquetas: ['etiquetas', 'tags', 'etiqueta'],
    notas: ['notas', 'nota', 'notes'],
}

/** Importa contactos. Los que ya existen se actualizan (nombre, etapa, etiquetas sumadas). */
export function importarCsv(contenido) {
    const filas = parsearCsv(contenido)
    if (filas.length < 2) return { error: 'El archivo no tiene filas. La primera fila tiene que ser el encabezado (nombre, telefono, ...).' }
    const encabezado = filas[0].map((c) => c.trim().toLowerCase())
    const col = {}
    for (const [campo, alias] of Object.entries(ALIAS_COLUMNAS)) {
        const i = encabezado.findIndex((c) => alias.includes(c))
        if (i > -1) col[campo] = i
    }
    if (col.numero === undefined) return { error: 'No encontré la columna del teléfono. Llamala "telefono".' }
    if (filas.length - 1 > 5000) return { error: 'Máximo 5000 contactos por archivo.' }

    sincronizarContactos()
    let creados = 0
    let actualizados = 0
    const errores = []
    transaccion(() => {
        filas.slice(1).forEach((f, i) => {
            const v = (campo) => (col[campo] === undefined ? undefined : String(f[col[campo]] ?? '').trim())
            const numero = normalizarNumero(v('numero'))
            if (!numero) {
                if (errores.length < 20) errores.push('Fila ' + (i + 2) + ': teléfono inválido "' + (v('numero') ?? '') + '"')
                return
            }
            const etapa = ETAPAS.includes(String(v('etapa') ?? '').toLowerCase()) ? v('etapa').toLowerCase() : undefined
            const existente = obtenerContacto(numero)
            if (existente) {
                const cambios = { etiquetas: [...existente.etiquetas, ...normalizarEtiquetas(v('etiquetas'))] }
                if (v('nombre')) cambios.nombre = v('nombre')
                if (etapa) cambios.etapa = etapa
                if (v('notas')) cambios.notas = existente.notas ? existente.notas + '\n' + v('notas') : v('notas')
                actualizarContacto(numero, cambios)
                actualizados++
            } else {
                const r = crearContacto({ numero, nombre: v('nombre'), etapa, etiquetas: v('etiquetas'), notas: v('notas') })
                if (r.contacto) {
                    db.prepare("UPDATE contactos SET origen = 'importado' WHERE numero = ?").run(numero)
                    creados++
                }
            }
        })
    })
    return { creados, actualizados, errores }
}

/* ---------- Bandeja de entrada ---------- */
const ESTADO_A_VISTA = { activo: 'abierta', pendiente: 'pendiente', resuelto: 'cerrada' }
export const VISTA_A_ESTADO = { abierta: 'activo', pendiente: 'pendiente', cerrada: 'resuelto' }

function leidoHasta(numero) {
    return db.prepare('SELECT leido_hasta FROM lecturas WHERE numero = ?').get(String(numero))?.leido_hasta ?? ''
}

export function marcarLeido(numero) {
    db.prepare(
        'INSERT INTO lecturas (numero, leido_hasta) VALUES (?, ?) ON CONFLICT(numero) DO UPDATE SET leido_hasta = excluded.leido_hasta'
    ).run(String(numero), ahora())
}

function noLeidos(c, hasta) {
    let n = 0
    for (let i = c.mensajes.length - 1; i >= 0; i--) {
        const m = c.mensajes[i]
        if (m.fecha <= hasta) break
        if (m.rol === 'cliente') n++
    }
    return n
}

export function listarConversaciones({ estado = 'abierta', filtro = 'todos', q = '' } = {}) {
    sincronizarContactos()
    const contactos = new Map(db.prepare('SELECT * FROM contactos').all().map((f) => [f.numero, filaAContacto(f)]))
    const lecturas = new Map(db.prepare('SELECT * FROM lecturas').all().map((f) => [f.numero, f.leido_hasta]))
    const b = String(q).toLowerCase().trim()

    const conteos = { abierta: 0, pendiente: 0, cerrada: 0, todas: 0 }
    const lista = []
    for (const c of obtenerClientes()) {
        const contacto = contactos.get(String(c.numero))
        const vista = ESTADO_A_VISTA[c.estado] ?? 'abierta'
        const visibles = c.mensajes.filter((m) => m.rol !== 'sistema')
        const ultimo = visibles[visibles.length - 1]
        const item = {
            numero: c.numero,
            nombre: contacto?.nombre || c.nombre || '',
            estado: vista,
            etapa: contacto?.etapa ?? 'nuevo',
            etiquetas: contacto?.etiquetas ?? [],
            vip: !!contacto?.vip,
            noLeidos: noLeidos(c, lecturas.get(String(c.numero)) ?? ''),
            ultimoContacto: c.ultimoContacto,
            ultimoTexto: ultimo ? ultimo.texto.slice(0, 140) : '',
            ultimoRol: ultimo ? ultimo.rol : '',
            botPausado: Number(c.pausaHasta) > Date.now(),
        }
        conteos[vista]++
        conteos.todas++
        if (estado !== 'todas' && vista !== estado) continue
        if (filtro === 'noleidos' && !item.noLeidos) continue
        if (filtro === 'vip' && !item.vip) continue
        if (b && !item.nombre.toLowerCase().includes(b) && !item.numero.includes(b)) continue
        lista.push(item)
    }
    lista.sort((a, b2) => String(b2.ultimoContacto).localeCompare(String(a.ultimoContacto)))
    const noLeidasTotal = obtenerClientes().filter((c) => noLeidos(c, lecturas.get(String(c.numero)) ?? '') > 0).length
    return { conversaciones: lista, conteos, noLeidasTotal }
}

export function detalleConversacion(numero) {
    sincronizarContactos()
    const c = obtenerCliente(numero)
    if (!c) return null
    const contacto = obtenerContacto(numero)
    return {
        numero: c.numero,
        nombre: contacto?.nombre || c.nombre || '',
        nombreWhatsapp: c.nombre || '',
        estado: ESTADO_A_VISTA[c.estado] ?? 'abierta',
        motivo: c.motivo || '',
        primerContacto: c.primerContacto,
        botPausado: Number(c.pausaHasta) > Date.now(),
        pausaHasta: c.pausaHasta || 0,
        contacto,
        leidoHasta: leidoHasta(numero),
        mensajes: c.mensajes.slice(-500),
    }
}

/* ---------- Respuestas rápidas ---------- */
export const MAX_FIJADAS = 6

const filaARespuesta = (f) => ({ id: f.id, titulo: f.titulo, texto: f.texto, fijada: !!f.fijada })

export function listarRespuestas() {
    return db.prepare('SELECT * FROM respuestas ORDER BY fijada DESC, titulo COLLATE NOCASE').all().map(filaARespuesta)
}

export function guardarRespuesta({ id, titulo, texto: cuerpo, fijada }) {
    const t = texto(titulo, 60)
    const c = texto(cuerpo, 1500)
    if (!t || !c) return { error: 'Completá el título y el texto.' }
    const fijadas = db.prepare('SELECT COUNT(*) AS n FROM respuestas WHERE fijada = 1 AND id != ?').get(Number(id) || 0).n
    if (fijada && fijadas >= MAX_FIJADAS) return { error: 'Ya hay ' + MAX_FIJADAS + ' respuestas fijadas. Desfijá una antes.' }
    if (id) {
        const r = db.prepare('UPDATE respuestas SET titulo = ?, texto = ?, fijada = ? WHERE id = ?').run(t, c, fijada ? 1 : 0, Number(id))
        if (!r.changes) return { error: 'Esa respuesta ya no existe.' }
        return { ok: true }
    }
    db.prepare('INSERT INTO respuestas (titulo, texto, fijada, creado) VALUES (?, ?, ?, ?)').run(t, c, fijada ? 1 : 0, ahora())
    return { ok: true }
}

export function eliminarRespuesta(id) {
    return db.prepare('DELETE FROM respuestas WHERE id = ?').run(Number(id)).changes > 0
}
