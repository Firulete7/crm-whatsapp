/* ================================================================== */
/*  Dashboard, cierre de caja, documentos, info del equipo y ranking    */
/* ================================================================== */
import { db, ahora, leerAjuste, guardarAjuste } from '../db.js'
import { json, parametro, cuerpo, ruta, texto, numeroValido, registrarEvento } from '../http.js'
import { listarContactos, ETAPAS } from '../datos.js'
import { obtenerClientes } from '../../panel.js'

const DIA_MS = 24 * 3600 * 1000
const fechaLocal = (v) => {
    const d = new Date(v)
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}
const mesDe = (v) => fechaLocal(v).slice(0, 7)

/* ---------- Rendimiento por agente (primera respuesta humana) ---------- */
function rendimientoAgentes(desde) {
    const usuarios = db.prepare('SELECT id, nombre, rol FROM usuarios WHERE activo = 1').all()
    const porNombre = new Map(usuarios.map((u) => [u.nombre, { nombre: u.nombre, rol: u.rol, mensajes: 0, tiempos: [], cerrados: 0, chats: new Set() }]))
    for (const c of obtenerClientes()) {
        let esperando = null
        for (const m of c.mensajes) {
            if (m.fecha < desde) {
                if (m.rol === 'cliente') esperando = null
                continue
            }
            if (m.rol === 'cliente') {
                if (esperando === null) esperando = m.fecha
            } else if (m.rol === 'humano') {
                const a = porNombre.get(m.autor)
                if (a) {
                    a.mensajes++
                    a.chats.add(c.numero)
                    if (esperando !== null) a.tiempos.push((new Date(m.fecha) - new Date(esperando)) / 1000)
                }
                esperando = null
            }
        }
    }
    for (const e of db.prepare("SELECT usuario FROM eventos WHERE tipo = 'conversacion_cerrada' AND fecha >= ?").all(desde)) {
        const a = porNombre.get(e.usuario)
        if (a) a.cerrados++
    }
    const pendientesPor = new Map()
    return [...porNombre.values()].map((a) => {
        const t = a.tiempos
        return {
            nombre: a.nombre,
            rol: a.rol,
            mensajes: a.mensajes,
            chats: a.chats.size,
            cerrados: a.cerrados,
            pendientes: pendientesPor.get(a.nombre) ?? 0,
            respMin: t.length ? Math.min(...t) : null,
            respProm: t.length ? t.reduce((x, y) => x + y, 0) / t.length : null,
            respMax: t.length ? Math.max(...t) : null,
            muestras: t.length,
        }
    })
}

function dashboard() {
    const hace30 = new Date(Date.now() - 30 * DIA_MS).toISOString()
    const contactos = listarContactos()
    const clientes = obtenerClientes()
    const lecturas = new Map(db.prepare('SELECT * FROM lecturas').all().map((f) => [f.numero, f.leido_hasta]))

    let entrantes = 0
    let salientes = 0
    let sinLeer = 0
    const estados = { abierta: 0, pendiente: 0, cerrada: 0 }
    const dias = []
    for (let i = 13; i >= 0; i--) dias.push({ fecha: fechaLocal(Date.now() - i * DIA_MS), entrantes: 0, salientes: 0 })
    const porDia = new Map(dias.map((d) => [d.fecha, d]))
    for (const c of clientes) {
        estados[{ activo: 'abierta', pendiente: 'pendiente', resuelto: 'cerrada' }[c.estado] ?? 'abierta']++
        const hasta = lecturas.get(String(c.numero)) ?? ''
        if (c.mensajes.some((m) => m.rol === 'cliente' && m.fecha > hasta)) sinLeer++
        for (const m of c.mensajes) {
            if (m.rol === 'sistema') continue
            const d = porDia.get(fechaLocal(m.fecha))
            if (m.rol === 'cliente') {
                if (m.fecha >= hace30) entrantes++
                if (d) d.entrantes++
            } else {
                if (m.fecha >= hace30) salientes++
                if (d) d.salientes++
            }
        }
    }
    const ventas = db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(monto), 0) AS total FROM ventas WHERE estado = 'confirmada' AND creado >= ?").get(hace30)
    const porVerificar = db.prepare("SELECT COUNT(*) AS n FROM ventas WHERE estado = 'por_verificar'").get().n
    const difusiones = db.prepare('SELECT id, nombre, estado, creado FROM difusiones ORDER BY id DESC LIMIT 5').all()
    for (const d of difusiones) {
        const r = db.prepare("SELECT COUNT(*) AS total, SUM(estado = 'enviado') AS enviados FROM difusion_destinos WHERE difusion_id = ?").get(d.id)
        d.total = r.total
        d.enviados = r.enviados ?? 0
    }
    return {
        tarjetas: {
            contactos: contactos.length,
            optIn: contactos.filter((c) => c.optIn).length,
            leads: contactos.filter((c) => c.origen === 'landing' && c.creado >= hace30).length,
            sinLeer,
            difusiones30: db.prepare('SELECT COUNT(*) AS n FROM difusiones WHERE creado >= ?').get(hace30).n,
            entrantes,
            salientes,
            ventas30: ventas.n,
            ingresos30: ventas.total,
            porVerificar,
        },
        pipeline: ETAPAS.map((e) => ({ etapa: e, cantidad: contactos.filter((c) => c.etapa === e).length })),
        estados,
        dias,
        difusiones,
        agentes: rendimientoAgentes(hace30),
    }
}

/* ---------- Cierre de caja ---------- */
const AJUSTES_CAJA = {
    saldos: ['Efectivo', 'Mercado Pago', 'Banco', 'Otro'],
    tiposGasto: ['Insumos', 'Publicidad', 'Sueldos', 'Servicios', 'Otros'],
}
const ajustesCaja = () => leerAjuste('caja', AJUSTES_CAJA)
const TURNOS = ['mañana', 'tarde', 'noche']

function filaCierre(f) {
    return { ...f, saldos: JSON.parse(f.saldos), gastos: JSON.parse(f.gastos), propinas: JSON.parse(f.propinas) }
}

function guardarCierre(d, usuario) {
    if (!TURNOS.includes(d.turno)) return { error: 'Elegí el turno.' }
    const inicio = new Date(d.inicio)
    const fin = new Date(d.fin)
    if (isNaN(inicio) || isNaN(fin)) return { error: 'Completá fecha y hora de inicio y de fin.' }
    if (fin <= inicio) return { error: 'El fin del turno tiene que ser después del inicio.' }
    const ingreso = numeroValido(d.ingreso)
    const real = numeroValido(d.real, { min: -1e12 })
    if (ingreso === null) return { error: 'El ingreso no es un número válido.' }
    if (real === null) return { error: 'Completá el monto real final.' }
    const nombres = ajustesCaja().saldos
    const saldos = nombres.map((nombre, i) => ({ nombre, monto: numeroValido(d.saldos?.[i]) ?? 0 }))
    const gastos = (Array.isArray(d.gastos) ? d.gastos : [])
        .map((g) => ({ tipo: texto(g.tipo, 40), descripcion: texto(g.descripcion, 200), monto: numeroValido(g.monto) ?? 0 }))
        .filter((g) => g.monto > 0)
        .slice(0, 100)
    const propinas = (Array.isArray(d.propinas) ? d.propinas : [])
        .map((p) => ({ usuario: texto(p.usuario, 60), monto: numeroValido(p.monto) ?? 0 }))
        .filter((p) => p.monto > 0)
        .slice(0, 100)
    const subtotal = ingreso + saldos.reduce((a, s) => a + s.monto, 0)
    const totalGastos = gastos.reduce((a, g) => a + g.monto, 0)
    const esperado = Math.round((subtotal - totalGastos) * 100) / 100
    const diferencia = Math.round((real - esperado) * 100) / 100
    const cajero = db.prepare('SELECT id, nombre FROM usuarios WHERE id = ?').get(Number(d.cajeroId)) ?? usuario
    const r = db
        .prepare(
            `INSERT INTO cierres (turno, inicio, fin, cajero_id, cajero, ingreso, saldos, gastos, propinas, esperado, real, diferencia, notas, creado, creado_por)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(d.turno, inicio.toISOString(), fin.toISOString(), cajero.id, cajero.nombre, ingreso, JSON.stringify(saldos), JSON.stringify(gastos), JSON.stringify(propinas), esperado, real, diferencia, texto(d.notas, 1000), ahora(), usuario.nombre)
    registrarEvento(usuario, 'cierre_caja', { detalle: { id: Number(r.lastInsertRowid), esperado, real, diferencia } })
    return { ok: true, id: Number(r.lastInsertRowid), esperado, diferencia }
}

function estadisticasCaja() {
    const meses = new Map()
    for (const f of db.prepare('SELECT * FROM cierres ORDER BY inicio').all().map(filaCierre)) {
        const m = mesDe(f.inicio)
        const x = meses.get(m) ?? { mes: m, cierres: 0, ingresos: 0, gastos: 0, propinas: 0, esperado: 0, real: 0, diferencia: 0, gastosPorTipo: {} }
        x.cierres++
        x.ingresos += f.ingreso + f.saldos.reduce((a, s) => a + s.monto, 0)
        for (const g of f.gastos) {
            x.gastos += g.monto
            x.gastosPorTipo[g.tipo || 'Sin tipo'] = (x.gastosPorTipo[g.tipo || 'Sin tipo'] ?? 0) + g.monto
        }
        x.propinas += f.propinas.reduce((a, p) => a + p.monto, 0)
        x.esperado += f.esperado
        x.real += f.real
        x.diferencia += f.diferencia
        meses.set(m, x)
    }
    return [...meses.values()].reverse()
}

/* ---------- Info del equipo ---------- */
const TABLAS_INICIALES = [
    { nombre: 'Alias', columnas: ['Apodo', 'Alias / CBU', 'Nombre completo'], soloAdmin: 0 },
    { nombre: 'Horarios', columnas: ['Persona', 'Días', 'Horario'], soloAdmin: 0 },
    { nombre: 'Sueldos', columnas: ['Persona', 'Monto', 'Notas'], soloAdmin: 1 },
]
function asegurarTablas() {
    if (db.prepare('SELECT COUNT(*) AS n FROM tablas_info').get().n) return
    TABLAS_INICIALES.forEach((t, i) =>
        db.prepare('INSERT INTO tablas_info (nombre, columnas, filas, solo_admin, orden, actualizado) VALUES (?, ?, ?, ?, ?, ?)').run(t.nombre, JSON.stringify(t.columnas), '[]', t.soloAdmin, i, ahora())
    )
}

/* ---------- Ranking ---------- */
const PUNTOS = { respuesta: 1, cerrada: 3, ganado: 5, venta: 5, mision: 10 }
const MISIONES = [
    { id: 'chats', texto: 'Respondé 20 chats', meta: 20 },
    { id: 'cerradas', texto: 'Cerrá 10 conversaciones', meta: 10 },
    { id: 'rapido', texto: 'Respondé 5 chats en menos de 5 minutos', meta: 5 },
]

function ranking(mes) {
    const usuarios = db.prepare('SELECT nombre FROM usuarios WHERE activo = 1').all().map((u) => u.nombre)
    const filas = new Map(usuarios.map((n) => [n, { nombre: n, total: 0, dias: {} }]))
    const progreso = new Map() // nombre|dia -> {chats, cerradas, rapido}
    const sumar = (nombre, dia, pts) => {
        const f = filas.get(nombre)
        if (!f) return
        f.total += pts
        f.dias[dia] = (f.dias[dia] ?? 0) + pts
    }
    const prog = (nombre, dia) => {
        const k = nombre + '|' + dia
        if (!progreso.has(k)) progreso.set(k, { chats: new Set(), cerradas: 0, rapido: 0 })
        return progreso.get(k)
    }
    for (const c of obtenerClientes()) {
        let esperando = null
        for (const m of c.mensajes) {
            if (m.rol === 'cliente') {
                if (esperando === null) esperando = m.fecha
            } else if (m.rol === 'humano') {
                if (mesDe(m.fecha) === mes && filas.has(m.autor)) {
                    const dia = fechaLocal(m.fecha)
                    const p = prog(m.autor, dia)
                    if (!p.chats.has(c.numero)) {
                        p.chats.add(c.numero)
                        sumar(m.autor, dia, PUNTOS.respuesta)
                    }
                    if (esperando !== null && new Date(m.fecha) - new Date(esperando) < 5 * 60 * 1000) p.rapido++
                }
                esperando = null
            }
        }
    }
    const desde = mes + '-01'
    const hasta = mes + '-32'
    for (const e of db.prepare("SELECT * FROM eventos WHERE fecha >= ? AND fecha < ? AND tipo IN ('conversacion_cerrada', 'etapa')").all(desde, hasta)) {
        const dia = fechaLocal(e.fecha)
        if (e.tipo === 'conversacion_cerrada') {
            sumar(e.usuario, dia, PUNTOS.cerrada)
            if (filas.has(e.usuario)) prog(e.usuario, dia).cerradas++
        } else if (JSON.parse(e.detalle || '{}').etapa === 'ganado') sumar(e.usuario, dia, PUNTOS.ganado)
    }
    for (const v of db.prepare("SELECT creado_por, creado FROM ventas WHERE estado = 'confirmada' AND creado >= ? AND creado < ?").all(desde, hasta)) {
        sumar(v.creado_por, fechaLocal(v.creado), PUNTOS.venta)
    }
    for (const [k, p] of progreso) {
        const [nombre, dia] = k.split('|')
        if (p.chats.size >= MISIONES[0].meta) sumar(nombre, dia, PUNTOS.mision)
        if (p.cerradas >= MISIONES[1].meta) sumar(nombre, dia, PUNTOS.mision)
        if (p.rapido >= MISIONES[2].meta) sumar(nombre, dia, PUNTOS.mision)
    }
    const hoy = fechaLocal(Date.now())
    const misionesHoy = usuarios.map((n) => {
        const p = progreso.get(n + '|' + hoy) ?? { chats: new Set(), cerradas: 0, rapido: 0 }
        return { nombre: n, chats: p.chats.size, cerradas: p.cerradas, rapido: p.rapido }
    })
    const config = db.prepare('SELECT * FROM ranking_meses WHERE mes = ?').get(mes) ?? { mes, premio: '', meta: 0 }
    return {
        mes,
        filas: [...filas.values()].sort((a, b) => b.total - a.total),
        misiones: MISIONES,
        misionesHoy,
        puntos: PUNTOS,
        premio: config.premio,
        meta: config.meta,
    }
}

/* ================================================================== */
export function montarNegocio(server) {
    server.get('/crm/api/dashboard', ruta((req, res) => json(res, dashboard())))

    /* ----- Caja ----- */
    server.get(
        '/crm/api/caja',
        ruta((req, res) => {
            const cierres = db.prepare('SELECT * FROM cierres ORDER BY inicio DESC LIMIT 200').all().map(filaCierre)
            const usuarios = db.prepare('SELECT id, nombre FROM usuarios WHERE activo = 1 ORDER BY nombre').all()
            json(res, { ajustes: ajustesCaja(), turnos: TURNOS, cierres, usuarios, estadisticas: estadisticasCaja() })
        })
    )
    server.post(
        '/crm/api/caja',
        ruta(
            (req, res, usuario) => {
                const r = guardarCierre(cuerpo(req), usuario)
                if (r.error) return json(res, r, 400)
                json(res, r)
            },
            { accion: true }
        )
    )
    server.post(
        '/crm/api/caja/eliminar',
        ruta(
            (req, res, usuario) => {
                const id = Number(parametro(req, 'id'))
                if (!db.prepare('DELETE FROM cierres WHERE id = ?').run(id).changes) return json(res, { error: 'Ese cierre no existe.' }, 404)
                registrarEvento(usuario, 'cierre_eliminado', { detalle: { id } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.post(
        '/crm/api/caja/ajustes',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const saldos = (Array.isArray(d.saldos) ? d.saldos : []).map((s) => texto(s, 30)).filter(Boolean).slice(0, 6)
                const tiposGasto = (Array.isArray(d.tiposGasto) ? d.tiposGasto : []).map((s) => texto(s, 30)).filter(Boolean).slice(0, 20)
                if (!saldos.length) return json(res, { error: 'Dejá al menos un saldo.' }, 400)
                guardarAjuste('caja', { saldos, tiposGasto })
                registrarEvento(usuario, 'ajustes_caja')
                json(res, { ok: true, ajustes: ajustesCaja() })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Documentos ----- */
    server.get('/crm/api/documentos', ruta((req, res) => json(res, { documentos: db.prepare('SELECT * FROM documentos ORDER BY categoria, titulo COLLATE NOCASE').all() })))
    server.post(
        '/crm/api/documentos',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const titulo = texto(d.titulo, 100)
                if (!titulo) return json(res, { error: 'Escribí un título.' }, 400)
                const datos = [titulo, texto(d.categoria, 40), texto(d.contenido, 20000), ahora(), usuario.nombre]
                if (d.id) {
                    if (!db.prepare('UPDATE documentos SET titulo = ?, categoria = ?, contenido = ?, actualizado = ?, autor = ? WHERE id = ?').run(...datos, Number(d.id)).changes) {
                        return json(res, { error: 'Ese documento ya no existe.' }, 404)
                    }
                } else db.prepare('INSERT INTO documentos (titulo, categoria, contenido, actualizado, autor) VALUES (?, ?, ?, ?, ?)').run(...datos)
                registrarEvento(usuario, d.id ? 'documento_editado' : 'documento_creado', { detalle: { titulo } })
                json(res, { ok: true })
            },
            { accion: true }
        )
    )
    server.post(
        '/crm/api/documentos/eliminar',
        ruta(
            (req, res, usuario) => {
                const id = Number(parametro(req, 'id'))
                if (!db.prepare('DELETE FROM documentos WHERE id = ?').run(id).changes) return json(res, { error: 'Ese documento no existe.' }, 404)
                registrarEvento(usuario, 'documento_eliminado', { detalle: { id } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Info del equipo ----- */
    server.get(
        '/crm/api/info',
        ruta((req, res, usuario) => {
            asegurarTablas()
            const tablas = db
                .prepare('SELECT * FROM tablas_info ORDER BY orden, nombre')
                .all()
                .filter((t) => usuario.rol === 'admin' || !t.solo_admin)
                .map((t) => ({ nombre: t.nombre, columnas: JSON.parse(t.columnas), filas: JSON.parse(t.filas), soloAdmin: !!t.solo_admin, actualizado: t.actualizado }))
            json(res, { tablas })
        })
    )
    server.post(
        '/crm/api/info',
        ruta(
            (req, res, usuario) => {
                const tablas = Array.isArray(cuerpo(req).tablas) ? cuerpo(req).tablas.slice(0, 20) : null
                if (!tablas) return json(res, { error: 'Datos inválidos.' }, 400)
                const limpias = []
                for (const t of tablas) {
                    const nombre = texto(t.nombre, 40)
                    const columnas = (Array.isArray(t.columnas) ? t.columnas : []).map((c) => texto(c, 40)).filter(Boolean).slice(0, 10)
                    if (!nombre || !columnas.length) return json(res, { error: 'Cada tabla necesita nombre y al menos una columna.' }, 400)
                    const filas = (Array.isArray(t.filas) ? t.filas : []).slice(0, 300).map((f) => columnas.map((_, i) => texto(f?.[i], 300)))
                    limpias.push({ nombre, columnas, filas, soloAdmin: t.soloAdmin ? 1 : 0 })
                }
                if (new Set(limpias.map((t) => t.nombre.toLowerCase())).size !== limpias.length) return json(res, { error: 'Hay dos tablas con el mismo nombre.' }, 400)
                db.exec('BEGIN')
                try {
                    db.exec('DELETE FROM tablas_info')
                    limpias.forEach((t, i) =>
                        db.prepare('INSERT INTO tablas_info (nombre, columnas, filas, solo_admin, orden, actualizado) VALUES (?, ?, ?, ?, ?, ?)').run(t.nombre, JSON.stringify(t.columnas), JSON.stringify(t.filas), t.soloAdmin, i, ahora())
                    )
                    db.exec('COMMIT')
                } catch (e) {
                    db.exec('ROLLBACK')
                    throw e
                }
                registrarEvento(usuario, 'info_equipo_editada')
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Ranking ----- */
    server.get(
        '/crm/api/ranking',
        ruta((req, res) => {
            const mes = /^\d{4}-\d{2}$/.test(parametro(req, 'mes') ?? '') ? parametro(req, 'mes') : mesDe(Date.now())
            json(res, ranking(mes))
        })
    )
    server.post(
        '/crm/api/ranking',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                if (!/^\d{4}-\d{2}$/.test(d.mes ?? '')) return json(res, { error: 'Mes inválido.' }, 400)
                const meta = Math.max(0, Math.min(100000, Math.round(Number(d.meta) || 0)))
                db.prepare('INSERT INTO ranking_meses (mes, premio, meta) VALUES (?, ?, ?) ON CONFLICT(mes) DO UPDATE SET premio = excluded.premio, meta = excluded.meta').run(d.mes, texto(d.premio, 200), meta)
                registrarEvento(usuario, 'ranking_premio', { detalle: { mes: d.mes } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )
}
