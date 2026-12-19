/* ================================================================== */
/*  Ventas (con comprobante y verificación) y archivos subidos          */
/* ================================================================== */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { db, ahora } from '../db.js'
import { json, parametro, cuerpo, ruta, texto, numeroValido, registrarEvento, leerCrudo, mismoOrigen } from '../http.js'
import { usuarioActual } from '../auth.js'
import { normalizarNumero, obtenerContacto, crearContacto, actualizarContacto, sincronizarContactos } from '../datos.js'
import { obtenerCliente } from '../../panel.js'
import { dispararWebhook } from '../webhooks.js'
import { avisarCompra, avisarInicioPago } from '../meta.js'

const DIR_ARCHIVOS = path.resolve('data', 'archivos')
fs.mkdirSync(DIR_ARCHIVOS, { recursive: true })

const TIPOS = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'application/pdf': 'pdf',
}
const MAX_ARCHIVO = 5 * 1024 * 1024

// Firma real de cada formato: no alcanza con creerle al navegador
function tipoReal(buf) {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
    if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp'
    if (buf.subarray(0, 4).toString() === 'GIF8') return 'image/gif'
    if (buf.subarray(0, 5).toString() === '%PDF-') return 'application/pdf'
    return null
}

const rutaArchivo = (id) => path.join(DIR_ARCHIVOS, id)
const idValido = (id) => /^[a-f0-9]{32}$/.test(String(id ?? ''))

function servirArchivo(res, fila) {
    res.setHeader('Content-Type', fila.tipo)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', fila.publico ? 'public, max-age=86400' : 'private, no-store')
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    if (fila.tipo === 'application/pdf') res.setHeader('Content-Disposition', 'inline; filename="comprobante.pdf"')
    fs.createReadStream(rutaArchivo(fila.id)).on('error', () => res.end()).pipe(res)
}

/* ---------- Ventas ---------- */
export const ESTADOS_VENTA = ['por_verificar', 'confirmada', 'rechazada', 'reembolsada']

function filaVenta(v) {
    return { ...v, comprobante: v.comprobante || null }
}

function resultados() {
    const meses = new Map()
    for (const v of db.prepare("SELECT * FROM ventas WHERE estado IN ('confirmada', 'reembolsada') ORDER BY creado").all()) {
        const m = v.creado.slice(0, 7)
        const x = meses.get(m) ?? { mes: m, ventas: 0, ingresos: 0, reembolsos: 0 }
        if (v.estado === 'confirmada') {
            x.ventas++
            x.ingresos += v.monto
        } else x.reembolsos += v.monto
        meses.set(m, x)
    }
    const porOrigen = new Map()
    for (const v of db.prepare("SELECT origen, monto FROM ventas WHERE estado = 'confirmada'").all()) {
        const o = v.origen || 'Sin origen'
        const x = porOrigen.get(o) ?? { origen: o, ventas: 0, ingresos: 0 }
        x.ventas++
        x.ingresos += v.monto
        porOrigen.set(o, x)
    }
    const porVendedor = db
        .prepare("SELECT creado_por AS vendedor, COUNT(*) AS ventas, SUM(monto) AS ingresos FROM ventas WHERE estado = 'confirmada' GROUP BY creado_por ORDER BY ingresos DESC")
        .all()
    return { meses: [...meses.values()].reverse(), porOrigen: [...porOrigen.values()].sort((a, b) => b.ingresos - a.ingresos), porVendedor }
}

function origenDeContacto(numero) {
    const c = obtenerContacto(numero)
    if (!c) return ''
    if (c.landingId) {
        const l = db.prepare('SELECT nombre FROM landings WHERE id = ?').get(c.landingId)
        if (l) return 'Landing: ' + l.nombre
    }
    return { whatsapp: 'WhatsApp', manual: 'Manual', importado: 'Importado', landing: 'Landing' }[c.origen] ?? c.origen
}

/* ================================================================== */
export function montarVentas(server) {
    /* ----- Archivos ----- */
    // Se sube el archivo crudo (Content-Type: el tipo del archivo). ?publico=1 para imágenes de landings.
    server.post(
        '/crm/api/archivos',
        ruta(
            async (req, res, usuario) => {
                const publico = parametro(req, 'publico') === '1'
                if (publico && usuario.rol !== 'admin') return json(res, { error: 'Solo un administrador puede subir imágenes públicas.' }, 403)
                const buf = await leerCrudo(req, MAX_ARCHIVO)
                if (!buf) return json(res, { error: 'El archivo supera los 5 MB.' }, 413)
                const tipo = tipoReal(buf)
                if (!tipo || (publico && tipo === 'application/pdf')) {
                    return json(res, { error: publico ? 'Subí una imagen JPG, PNG, WEBP o GIF.' : 'Subí una imagen (JPG, PNG, WEBP) o un PDF.' }, 400)
                }
                const id = crypto.randomBytes(16).toString('hex')
                fs.writeFileSync(rutaArchivo(id), buf)
                db.prepare('INSERT INTO archivos (id, nombre, tipo, tamano, publico, creado) VALUES (?, ?, ?, ?, ?, ?)').run(
                    id,
                    texto(decodeURIComponent(parametro(req, 'nombre') ?? 'archivo'), 120),
                    tipo,
                    buf.length,
                    publico ? 1 : 0,
                    ahora()
                )
                json(res, { ok: true, id, tipo, url: publico ? '/archivos/' + id : '/crm/api/archivo?id=' + id })
            },
            { accion: true }
        )
    )
    // Archivos privados (comprobantes): solo con sesión
    server.get('/crm/api/archivo', (req, res) => {
        if (!mismoOrigen(req) || !usuarioActual(req)) {
            res.statusCode = 403
            return res.end()
        }
        const id = parametro(req, 'id')
        const f = idValido(id) && db.prepare('SELECT * FROM archivos WHERE id = ?').get(id)
        if (!f || !fs.existsSync(rutaArchivo(id))) {
            res.statusCode = 404
            return res.end()
        }
        servirArchivo(res, f)
    })
    // Archivos públicos (imágenes de landings)
    server.get('/archivos/:id', (req, res) => {
        const id = req.params?.id
        const f = idValido(id) && db.prepare('SELECT * FROM archivos WHERE id = ? AND publico = 1').get(id)
        if (!f || !fs.existsSync(rutaArchivo(id))) {
            res.statusCode = 404
            return res.end()
        }
        servirArchivo(res, f)
    })

    /* ----- Ventas ----- */
    server.get(
        '/crm/api/ventas',
        ruta((req, res) => {
            const estado = parametro(req, 'estado')
            const filas = ESTADOS_VENTA.includes(estado)
                ? db.prepare('SELECT * FROM ventas WHERE estado = ? ORDER BY creado DESC LIMIT 500').all(estado)
                : db.prepare('SELECT * FROM ventas ORDER BY creado DESC LIMIT 500').all()
            const conteos = Object.fromEntries(ESTADOS_VENTA.map((e) => [e, db.prepare('SELECT COUNT(*) AS n FROM ventas WHERE estado = ?').get(e).n]))
            json(res, { ventas: filas.map(filaVenta), conteos, resultados: resultados() })
        })
    )

    server.post(
        '/crm/api/ventas',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                sincronizarContactos()
                const pedido = String(d.numero ?? '')
                const numero = obtenerContacto(pedido) || obtenerCliente(pedido) ? pedido : normalizarNumero(pedido)
                if (!numero) return json(res, { error: 'Elegí un contacto o escribí un teléfono válido.' }, 400)
                const monto = numeroValido(d.monto, { min: 0.01 })
                if (monto === null) return json(res, { error: 'El monto tiene que ser mayor a 0.' }, 400)
                const comprobante = d.comprobante && idValido(d.comprobante) && db.prepare('SELECT 1 FROM archivos WHERE id = ?').get(d.comprobante) ? d.comprobante : null
                if (!obtenerContacto(numero)) crearContacto({ numero, nombre: d.nombre })
                const contacto = obtenerContacto(numero)
                const r = db
                    .prepare(
                        `INSERT INTO ventas (numero, nombre, concepto, monto, estado, comprobante, origen, notas, creado, creado_por, actualizado)
                         VALUES (?, ?, ?, ?, 'por_verificar', ?, ?, ?, ?, ?, ?)`
                    )
                    .run(numero, contacto?.nombre || texto(d.nombre, 80), texto(d.concepto, 200), monto, comprobante, origenDeContacto(numero), texto(d.notas, 1000), ahora(), usuario.nombre, ahora())
                registrarEvento(usuario, 'venta_creada', { numero, detalle: { id: Number(r.lastInsertRowid), monto } })
                avisarInicioPago(numero, monto) // "Iniciar pago" a Meta si vino de una landing
                json(res, { ok: true, id: Number(r.lastInsertRowid) })
            },
            { accion: true }
        )
    )

    // Verificación: confirmar / rechazar / reembolsar (solo administrador)
    server.post(
        '/crm/api/venta/estado',
        ruta(
            (req, res, usuario) => {
                const id = Number(parametro(req, 'id'))
                const { estado, marcarGanado } = cuerpo(req)
                if (!ESTADOS_VENTA.includes(estado)) return json(res, { error: 'Estado desconocido.' }, 400)
                const v = db.prepare('SELECT * FROM ventas WHERE id = ?').get(id)
                if (!v) return json(res, { error: 'Esa venta no existe.' }, 404)
                db.prepare('UPDATE ventas SET estado = ?, verificado_por = ?, actualizado = ? WHERE id = ?').run(estado, usuario.nombre, ahora(), id)
                if (estado === 'confirmada' && marcarGanado !== false && obtenerContacto(v.numero)) actualizarContacto(v.numero, { etapa: 'ganado' })
                registrarEvento(usuario, 'venta_' + estado, { numero: v.numero, detalle: { id, monto: v.monto } })
                if (estado === 'confirmada' && v.estado !== 'confirmada') {
                    dispararWebhook('venta.confirmada', { id, numero: v.numero, monto: v.monto, concepto: v.concepto })
                    avisarCompra(v.numero, v.monto) // Purchase a Meta si vino de una landing con CAPI
                }
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    server.post(
        '/crm/api/venta/eliminar',
        ruta(
            (req, res, usuario) => {
                const id = Number(parametro(req, 'id'))
                if (!db.prepare('DELETE FROM ventas WHERE id = ?').run(id).changes) return json(res, { error: 'Esa venta no existe.' }, 404)
                registrarEvento(usuario, 'venta_eliminada', { detalle: { id } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )
}
