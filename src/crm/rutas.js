/* ================================================================== */
/*  Rutas del CRM: http://localhost:3008/crm                           */
/* ================================================================== */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { db } from './db.js'
import { json, parametro, cuerpo, ipDe, esLocal, ruta, registrarEvento } from './http.js'
import {
    hayUsuarios,
    crearUsuario,
    usuarioPublico,
    ingresar,
    verificarClave,
    cambiarClave,
    abrirSesion,
    cerrarSesion,
    usuarioActual,
    CLAVE_MINIMA,
} from './auth.js'
import {
    ETAPAS,
    normalizarNumero,
    listarContactos,
    crearContacto,
    actualizarContacto,
    eliminarContacto,
    todasLasEtiquetas,
    exportarCsv,
    importarCsv,
    listarConversaciones,
    detalleConversacion,
    marcarLeido,
    VISTA_A_ESTADO,
    obtenerContacto as obtenerContactoCrm,
    listarRespuestas,
    guardarRespuesta,
    eliminarRespuesta,
    MAX_FIJADAS,
} from './datos.js'
import { montarNegocio } from './modulos/negocio.js'
import { montarVentas } from './modulos/ventas.js'
import { montarLandings } from './modulos/landings.js'
import { montarDifusiones } from './modulos/difusiones.js'
import { montarAutomatizacion } from './modulos/automatizacion.js'
import { alCambiarEtapa } from './motor.js'
import { dispararWebhook } from './webhooks.js'
import { registrarMensaje, cambiarEstado, pausarBot, reactivarBot, eliminarCliente, obtenerCliente } from '../panel.js'

const PUBLICO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'publico')
const TIPOS_ESTATICOS = { css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8' }

const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function paginaHtml(res) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
    )
    res.end(fs.readFileSync(path.join(PUBLICO, 'index.html')))
}

/* ================================================================== */
export function montarCrm(server, { enviar }) {
    server.get('/crm', (req, res) => paginaHtml(res))
    server.get('/crm/', (req, res) => paginaHtml(res))

    server.get('/crm/assets/:archivo', (req, res) => {
        const nombre = String(req.params?.archivo ?? '')
        const m = /^[a-z0-9-]+\.(js|css)$/.exec(nombre)
        if (!m || !fs.existsSync(path.join(PUBLICO, nombre))) {
            res.statusCode = 404
            return res.end()
        }
        res.setHeader('Content-Type', TIPOS_ESTATICOS[m[1]])
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.end(fs.readFileSync(path.join(PUBLICO, nombre)))
    })

    montarNegocio(server)
    montarVentas(server)
    montarLandings(server)
    montarDifusiones(server, { enviar })
    montarAutomatizacion(server)

    /* ---------- Sesión ---------- */
    server.get(
        '/crm/api/estado',
        ruta(
            (req, res) => {
                const usuario = usuarioActual(req)
                json(res, {
                    configurado: hayUsuarios(),
                    puedeConfigurar: esLocal(req),
                    usuario: usuarioPublico(usuario),
                    etapas: ETAPAS,
                    maxFijadas: MAX_FIJADAS,
                    claveMinima: CLAVE_MINIMA,
                })
            },
            { sesion: false }
        )
    )

    // Primer uso: crea el administrador. Solo desde la misma computadora y si no hay usuarios.
    server.post(
        '/crm/api/configurar',
        ruta(
            (req, res) => {
                if (hayUsuarios()) return json(res, { error: 'El CRM ya está configurado.' }, 409)
                if (!esLocal(req)) return json(res, { error: 'La primera configuración se hace desde la computadora donde corre el bot.' }, 403)
                const { nombre, email, clave } = cuerpo(req)
                const n = String(nombre ?? '').trim().slice(0, 60)
                const e = String(email ?? '').trim().toLowerCase()
                if (!n) return json(res, { error: 'Escribí tu nombre.' }, 400)
                if (!EMAIL_OK.test(e)) return json(res, { error: 'El email no es válido.' }, 400)
                if (String(clave ?? '').length < CLAVE_MINIMA) return json(res, { error: 'La contraseña tiene que tener al menos ' + CLAVE_MINIMA + ' caracteres.' }, 400)
                const id = crearUsuario({ nombre: n, email: e, clave: String(clave), rol: 'admin' })
                abrirSesion(req, res, id)
                json(res, { ok: true })
            },
            { accion: true, sesion: false }
        )
    )

    server.post(
        '/crm/api/ingresar',
        ruta(
            (req, res) => {
                const { email, clave } = cuerpo(req)
                const r = ingresar(String(email ?? ''), String(clave ?? ''), ipDe(req))
                if (r.error) return json(res, { error: r.error }, 401)
                abrirSesion(req, res, r.usuario.id)
                json(res, { ok: true, usuario: usuarioPublico(r.usuario) })
            },
            { accion: true, sesion: false }
        )
    )

    server.post(
        '/crm/api/salir',
        ruta(
            (req, res) => {
                cerrarSesion(req, res)
                json(res, { ok: true })
            },
            { accion: true, sesion: false }
        )
    )

    server.post(
        '/crm/api/mi-clave',
        ruta(
            (req, res, usuario) => {
                const { actual, nueva } = cuerpo(req)
                if (!verificarClave(usuario.id, String(actual ?? ''))) return json(res, { error: 'La contraseña actual no es correcta.' }, 400)
                if (String(nueva ?? '').length < CLAVE_MINIMA) return json(res, { error: 'La nueva contraseña tiene que tener al menos ' + CLAVE_MINIMA + ' caracteres.' }, 400)
                cambiarClave(usuario.id, String(nueva))
                abrirSesion(req, res, usuario.id) // las otras sesiones se cierran; esta sigue
                json(res, { ok: true })
            },
            { accion: true }
        )
    )

    /* ---------- Bandeja de entrada ---------- */
    server.get(
        '/crm/api/conversaciones',
        ruta((req, res) => {
            json(
                res,
                listarConversaciones({
                    estado: parametro(req, 'estado') ?? 'abierta',
                    filtro: parametro(req, 'filtro') ?? 'todos',
                    q: parametro(req, 'q') ?? '',
                })
            )
        })
    )

    server.get(
        '/crm/api/conversacion',
        ruta((req, res) => {
            const numero = String(parametro(req, 'n') ?? '')
            const d = detalleConversacion(numero)
            if (!d) return json(res, { error: 'Esa conversación no existe.' }, 404)
            json(res, d)
        })
    )

    server.post(
        '/crm/api/conversacion/leida',
        ruta(
            (req, res) => {
                const numero = String(parametro(req, 'n') ?? '')
                if (!obtenerCliente(numero)) return json(res, { error: 'Esa conversación no existe.' }, 404)
                marcarLeido(numero)
                json(res, { ok: true })
            },
            { accion: true }
        )
    )

    server.post(
        '/crm/api/conversacion/estado',
        ruta(
            (req, res, usuario) => {
                const numero = String(parametro(req, 'n') ?? '')
                const estado = VISTA_A_ESTADO[cuerpo(req).estado]
                if (!estado) return json(res, { error: 'Estado desconocido.' }, 400)
                if (!cambiarEstado(numero, estado, usuario.nombre)) return json(res, { error: 'Esa conversación no existe.' }, 404)
                registrarEvento(usuario, estado === 'resuelto' ? 'conversacion_cerrada' : 'conversacion_' + cuerpo(req).estado, { numero })
                json(res, { ok: true })
            },
            { accion: true }
        )
    )

    server.post(
        '/crm/api/conversacion/bot',
        ruta(
            (req, res) => {
                const numero = String(parametro(req, 'n') ?? '')
                if (!obtenerCliente(numero)) return json(res, { error: 'Esa conversación no existe.' }, 404)
                const accion = cuerpo(req).accion
                if (accion === 'pausar') pausarBot(numero)
                else if (accion === 'reactivar') reactivarBot(numero)
                else return json(res, { error: 'Acción desconocida.' }, 400)
                json(res, { ok: true })
            },
            { accion: true }
        )
    )

    // Envía un mensaje por WhatsApp. Sirve también para escribirle a un contacto sin conversación.
    server.post(
        '/crm/api/conversacion/enviar',
        ruta(
            async (req, res, usuario) => {
                // Si la conversación existe se usa su identificador tal cual (puede ser un "...@lid"
                // de WhatsApp en vez de un teléfono); si no, tiene que ser un teléfono válido.
                const pedido = String(parametro(req, 'n') ?? '')
                const numero = obtenerCliente(pedido) ? pedido : normalizarNumero(pedido)
                if (!numero) return json(res, { error: 'Número inválido.' }, 400)
                const texto = String(cuerpo(req).texto ?? '').trim()
                if (!texto) return json(res, { error: 'Escribí un mensaje antes de enviar.' }, 400)
                if (texto.length > 1500) return json(res, { error: 'El mensaje es demasiado largo (máximo 1500 caracteres).' }, 400)
                try {
                    await Promise.race([
                        enviar(numero, texto),
                        new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('tiempo agotado')), 20000)),
                    ])
                } catch (e) {
                    console.error('No se pudo enviar desde el CRM:', e?.message ?? e)
                    return json(res, { error: 'No se pudo enviar. Revisá que WhatsApp esté conectado (pantalla Conexión).' }, 502)
                }
                registrarMensaje({ numero, rol: 'humano', texto, autor: usuario.nombre })
                pausarBot(numero)
                marcarLeido(numero)
                json(res, { ok: true })
            },
            { accion: true }
        )
    )

    /* ---------- Contactos ---------- */
    const filtrosContactos = (req) => ({
        q: parametro(req, 'q') ?? '',
        etapa: parametro(req, 'etapa') ?? '',
        etiqueta: parametro(req, 'etiqueta') ?? '',
        origen: parametro(req, 'origen') ?? '',
    })

    server.get(
        '/crm/api/contactos',
        ruta((req, res) => json(res, { contactos: listarContactos(filtrosContactos(req)), etiquetas: todasLasEtiquetas() }))
    )

    server.post(
        '/crm/api/contactos',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const r = crearContacto({ nombre: d.nombre, numero: d.numero, etapa: d.etapa, etiquetas: d.etiquetas, vip: d.vip, notas: d.notas, email: d.email, optIn: d.optIn })
                if (r.error) return json(res, { error: r.error }, 400)
                registrarEvento(usuario, 'contacto_creado', { numero: r.contacto.numero })
                json(res, r)
            },
            { accion: true }
        )
    )

    server.post(
        '/crm/api/contacto',
        ruta(
            (req, res, usuario) => {
                const numero = String(parametro(req, 'n') ?? '')
                const antes = obtenerContactoCrm(numero)
                const r = actualizarContacto(numero, cuerpo(req))
                if (r.error) return json(res, { error: r.error }, 400)
                if (antes && r.contacto.etapa !== antes.etapa) {
                    registrarEvento(usuario, 'etapa', { numero, detalle: { etapa: r.contacto.etapa, antes: antes.etapa } })
                    dispararWebhook('contacto.etapa', { numero, etapa: r.contacto.etapa, antes: antes.etapa })
                    alCambiarEtapa(numero, r.contacto.etapa, enviar)
                }
                json(res, r)
            },
            { accion: true }
        )
    )

    server.post(
        '/crm/api/contacto/eliminar',
        ruta(
            (req, res, usuario) => {
                const numero = String(parametro(req, 'n') ?? '')
                const a = eliminarContacto(numero)
                const b = eliminarCliente(numero)
                if (!a && !b) return json(res, { error: 'Ese contacto no existe.' }, 404)
                registrarEvento(usuario, 'contacto_eliminado', { numero })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    server.get(
        '/crm/api/contactos.csv',
        ruta(
            (req, res) => {
                const fecha = new Date().toISOString().slice(0, 10)
                res.setHeader('Content-Type', 'text/csv; charset=utf-8')
                res.setHeader('Content-Disposition', 'attachment; filename="contactos-' + fecha + '.csv"')
                res.setHeader('Cache-Control', 'no-store')
                res.end(exportarCsv(filtrosContactos(req)))
            },
            { rol: 'admin' }
        )
    )

    server.post(
        '/crm/api/contactos/importar',
        ruta(
            (req, res, usuario) => {
                const r = importarCsv(cuerpo(req).csv)
                if (r.error) return json(res, { error: r.error }, 400)
                registrarEvento(usuario, 'contactos_importados', { detalle: { creados: r.creados, actualizados: r.actualizados } })
                json(res, r)
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ---------- Respuestas rápidas ---------- */
    server.get('/crm/api/respuestas', ruta((req, res) => json(res, { respuestas: listarRespuestas() })))

    server.post(
        '/crm/api/respuestas',
        ruta(
            (req, res) => {
                const r = guardarRespuesta(cuerpo(req))
                if (r.error) return json(res, { error: r.error }, 400)
                json(res, { ok: true, respuestas: listarRespuestas() })
            },
            { accion: true, rol: 'admin' }
        )
    )

    server.post(
        '/crm/api/respuestas/eliminar',
        ruta(
            (req, res) => {
                if (!eliminarRespuesta(parametro(req, 'id'))) return json(res, { error: 'Esa respuesta ya no existe.' }, 404)
                json(res, { ok: true, respuestas: listarRespuestas() })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ---------- Equipo (solo administrador) ---------- */
    const listarUsuarios = () => db.prepare('SELECT * FROM usuarios ORDER BY activo DESC, nombre COLLATE NOCASE').all().map(usuarioPublico)
    const adminsActivos = () => db.prepare("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'admin' AND activo = 1").get().n

    server.get('/crm/api/usuarios', ruta((req, res) => json(res, { usuarios: listarUsuarios() }), { rol: 'admin' }))

    server.post(
        '/crm/api/usuarios',
        ruta(
            (req, res, yo) => {
                const { nombre, email, clave, rol } = cuerpo(req)
                const n = String(nombre ?? '').trim().slice(0, 60)
                const e = String(email ?? '').trim().toLowerCase()
                if (!n) return json(res, { error: 'Escribí el nombre.' }, 400)
                if (!EMAIL_OK.test(e)) return json(res, { error: 'El email no es válido.' }, 400)
                if (!['admin', 'agente'].includes(rol)) return json(res, { error: 'Rol desconocido.' }, 400)
                if (String(clave ?? '').length < CLAVE_MINIMA) return json(res, { error: 'La contraseña tiene que tener al menos ' + CLAVE_MINIMA + ' caracteres.' }, 400)
                if (db.prepare('SELECT 1 FROM usuarios WHERE email = ?').get(e)) return json(res, { error: 'Ya hay un usuario con ese email.' }, 400)
                crearUsuario({ nombre: n, email: e, clave: String(clave), rol })
                registrarEvento(yo, 'usuario_creado', { detalle: { nombre: n, rol } })
                json(res, { ok: true, usuarios: listarUsuarios() })
            },
            { accion: true, rol: 'admin' }
        )
    )

    server.post(
        '/crm/api/usuario',
        ruta(
            (req, res, yo) => {
                const id = Number(parametro(req, 'id'))
                const u = db.prepare('SELECT * FROM usuarios WHERE id = ?').get(id)
                if (!u) return json(res, { error: 'Ese usuario no existe.' }, 404)
                const { rol, activo, clave, nombre } = cuerpo(req)

                const quedaAdminActivo = (rol ?? u.rol) === 'admin' && (activo ?? !!u.activo)
                if (u.rol === 'admin' && u.activo && !quedaAdminActivo && adminsActivos() <= 1) {
                    return json(res, { error: 'Tiene que quedar al menos un administrador activo.' }, 400)
                }
                if (id === yo.id && activo === false) return json(res, { error: 'No podés desactivar tu propio usuario.' }, 400)
                // Se valida todo antes de cambiar nada
                if (rol !== undefined && !['admin', 'agente'].includes(rol)) return json(res, { error: 'Rol desconocido.' }, 400)
                const n = nombre === undefined ? null : String(nombre).trim().slice(0, 60)
                if (n === '') return json(res, { error: 'Escribí el nombre.' }, 400)
                if (clave !== undefined && String(clave).length < CLAVE_MINIMA) {
                    return json(res, { error: 'La contraseña tiene que tener al menos ' + CLAVE_MINIMA + ' caracteres.' }, 400)
                }

                if (rol !== undefined) db.prepare('UPDATE usuarios SET rol = ? WHERE id = ?').run(rol, id)
                if (n) db.prepare('UPDATE usuarios SET nombre = ? WHERE id = ?').run(n, id)
                if (activo !== undefined) {
                    db.prepare('UPDATE usuarios SET activo = ? WHERE id = ?').run(activo ? 1 : 0, id)
                    if (!activo) db.prepare('DELETE FROM sesiones WHERE usuario_id = ?').run(id)
                }
                if (clave !== undefined) cambiarClave(id, String(clave))
                registrarEvento(yo, 'usuario_editado', { detalle: { nombre: u.nombre, cambios: Object.keys(cuerpo(req)).filter((k) => k !== 'clave').concat(clave !== undefined ? ['contraseña'] : []) } })
                json(res, { ok: true, usuarios: listarUsuarios() })
            },
            { accion: true, rol: 'admin' }
        )
    )

    console.log('💼 CRM disponible en http://localhost:' + (process.env.PORT ?? 3008) + '/crm')
}
