/* ================================================================== */
/*  Landings                                                            */
/*  - Se arman por bloques. El editor guarda un BORRADOR; "Publicar"    */
/*    lo pasa a la versión pública (/p/slug).                           */
/*  - Enlace para el anuncio (/w/slug): registra el clic y abre         */
/*    WhatsApp con un código; cuando la persona escribe, el CRM asocia  */
/*    la conversación a la landing y avisa a Meta (Pixel + CAPI).       */
/*  - El formulario crea el contacto (origen "landing") con su opt-in.  */
/* ================================================================== */
import crypto from 'node:crypto'
import { db, ahora } from '../db.js'
import { json, parametro, cuerpo, ruta, texto, registrarEvento, mismoOrigen, ipDe } from '../http.js'
import { usuarioActual } from '../auth.js'
import { normalizarNumero, obtenerContacto, crearContacto, actualizarContacto, normalizarEtiquetas, sincronizarContactos } from '../datos.js'
import { ajustesGenerales } from '../motor.js'
import { estadoWhatsapp } from '../../conexion.js'
import { dispararWebhook } from '../webhooks.js'
import { metaDe, metaPublica, validarConexion, enviarEvento, nuevoEventId, nuevoCodigo, MARCA_CODIGO, cookies, fbcDe, avisarVisita, EVENTOS } from '../meta.js'

export const TIPOS_BLOQUE = ['encabezado', 'texto', 'imagen', 'video', 'lista', 'testimonio', 'preguntas', 'formulario', 'boton_whatsapp', 'boton_compra', 'producto', 'destacado', 'registro_rapido', 'confianza', 'pie']
export const ICONOS = ['regalo', 'rayo', 'estrella', 'escudo', 'soporte', 'reloj', 'camion', 'check', 'candado', 'corazon', 'etiqueta', 'chat']

export const PLANTILLAS = {
    oferta_whatsapp: {
        nombre: 'Oferta con botón de WhatsApp',
        tema: 'oscuro',
        bloques: [
            { tipo: 'encabezado', titulo: '¡Oferta imperdible!', subtitulo: 'Escribinos y te contamos cómo aprovecharla hoy.', boton: 'Quiero mi descuento', accion: 'whatsapp', mensaje: 'Hola! Quiero el descuento.' },
            { tipo: 'boton_whatsapp', texto: 'Escribinos por WhatsApp', mensaje: 'Hola! Quiero más información.' },
            { tipo: 'lista', titulo: '¿Por qué elegirnos?', items: ['Atención personalizada', 'Respuesta en minutos', 'Envíos a todo el país'] },
            { tipo: 'preguntas', items: [{ p: '¿Cómo compro?', r: 'Escribinos por WhatsApp y te guiamos paso a paso.' }] },
            { tipo: 'pie', texto: '© Todos los derechos reservados.' },
        ],
    },
    captacion: {
        nombre: 'Captación con formulario',
        tema: 'oscuro',
        bloques: [
            { tipo: 'encabezado', titulo: 'Dejanos tus datos y te contactamos', subtitulo: 'Sin compromiso. Te escribimos por WhatsApp.', boton: '', accion: 'formulario' },
            { tipo: 'formulario', titulo: 'Completá tus datos', boton: 'Quiero que me contacten', pedirEmail: false, mensajeExito: '¡Listo! Te escribimos en breve.', etiqueta: '' },
            { tipo: 'testimonio', texto: 'Me respondieron al toque y resolvieron todo.', autor: 'Cliente' },
            { tipo: 'pie', texto: '© Todos los derechos reservados.' },
        ],
    },
    producto: {
        nombre: 'Producto con compra',
        tema: 'claro',
        bloques: [
            { tipo: 'producto', nombre: 'Nombre del producto', precio: '$ 0', descripcion: 'Descripción corta del producto y sus beneficios.', imagen: '', boton: 'Comprar por WhatsApp', url: '' },
            { tipo: 'lista', titulo: 'Incluye', items: ['Garantía', 'Envío gratis', 'Cuotas sin interés'] },
            { tipo: 'boton_compra', texto: 'Comprar ahora', url: '', mensaje: 'Hola! Quiero comprar.' },
            { tipo: 'pie', texto: '© Todos los derechos reservados.' },
        ],
    },
    registro_rapido: {
        nombre: 'Registro rápido (un solo dato)',
        tema: 'oscuro',
        bloques: [
            { tipo: 'encabezado', etiqueta: 'Inscripción abierta', titulo: 'Sumate en *segundos*', subtitulo: 'Dejanos tu nombre y seguimos por WhatsApp.', boton: '', accion: 'whatsapp' },
            { tipo: 'destacado', icono: 'regalo', texto: '**10% de descuento** en tu primera compra' },
            { tipo: 'registro_rapido', campo: 'Tu nombre', boton: 'Quiero sumarme', mensaje: 'Hola! Soy {nombre} y quiero sumarme.', nota: 'Datos seguros · Sin tarjeta · Gratis' },
            { tipo: 'confianza', items: [{ icono: 'rayo', texto: 'Alta en segundos' }, { icono: 'soporte', texto: 'Soporte 24/7' }, { icono: 'escudo', texto: 'Datos protegidos' }] },
            { tipo: 'pie', texto: '© Todos los derechos reservados.' },
        ],
    },
    blanco: { nombre: 'En blanco', tema: 'oscuro', bloques: [{ tipo: 'encabezado', titulo: 'Título de la página', subtitulo: '', boton: '', accion: 'whatsapp' }] },
}

/* ---------- Validación ---------- */
const COLOR_OK = /^#[0-9a-fA-F]{6}$/
const ARCHIVO_OK = /^[a-f0-9]{32}$/
const t = (v, n) => texto(v, n)
const archivo = (v) => (ARCHIVO_OK.test(v ?? '') ? v : '')
function urlSegura(v) {
    const s = String(v ?? '').trim().slice(0, 500)
    if (!s) return ''
    try {
        const u = new URL(s)
        return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : ''
    } catch {
        return ''
    }
}
function videoEmbed(url) {
    const s = String(url ?? '')
    let m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/.exec(s)
    if (m) return 'https://www.youtube-nocookie.com/embed/' + m[1]
    m = /vimeo\.com\/(?:video\/)?(\d{6,12})/.exec(s)
    if (m) return 'https://player.vimeo.com/video/' + m[1]
    return ''
}

function limpiarBloque(b) {
    switch (b?.tipo) {
        case 'encabezado':
            return { tipo: b.tipo, etiqueta: t(b.etiqueta, 40), titulo: t(b.titulo, 150), subtitulo: t(b.subtitulo, 300), imagen: archivo(b.imagen), boton: t(b.boton, 60), accion: ['whatsapp', 'formulario', 'url'].includes(b.accion) ? b.accion : 'whatsapp', mensaje: t(b.mensaje, 300), url: urlSegura(b.url) }
        case 'texto':
            return { tipo: b.tipo, texto: t(b.texto, 3000) }
        case 'imagen':
            return { tipo: b.tipo, imagen: archivo(b.imagen), alt: t(b.alt, 150) }
        case 'video':
            return { tipo: b.tipo, url: t(b.url, 300), titulo: t(b.titulo, 150) }
        case 'lista':
            return { tipo: b.tipo, titulo: t(b.titulo, 150), items: (Array.isArray(b.items) ? b.items : []).map((i) => t(i, 200)).filter(Boolean).slice(0, 15) }
        case 'testimonio':
            return { tipo: b.tipo, texto: t(b.texto, 600), autor: t(b.autor, 80) }
        case 'preguntas':
            return { tipo: b.tipo, items: (Array.isArray(b.items) ? b.items : []).map((i) => ({ p: t(i?.p, 200), r: t(i?.r, 1000) })).filter((i) => i.p).slice(0, 20) }
        case 'formulario':
            return { tipo: b.tipo, titulo: t(b.titulo, 150), boton: t(b.boton, 60) || 'Enviar', pedirEmail: !!b.pedirEmail, mensajeExito: t(b.mensajeExito, 300) || '¡Gracias! Te contactamos pronto.', etiqueta: t(b.etiqueta, 30) }
        case 'boton_whatsapp':
            return { tipo: b.tipo, texto: t(b.texto, 60) || 'Escribinos por WhatsApp', mensaje: t(b.mensaje, 300) }
        case 'boton_compra':
            return { tipo: b.tipo, texto: t(b.texto, 60) || 'Comprar', url: urlSegura(b.url), mensaje: t(b.mensaje, 300) }
        case 'producto':
            return { tipo: b.tipo, nombre: t(b.nombre, 120), precio: t(b.precio, 40), descripcion: t(b.descripcion, 1000), imagen: archivo(b.imagen), boton: t(b.boton, 60) || 'Comprar por WhatsApp', url: urlSegura(b.url) }
        case 'destacado':
            return { tipo: b.tipo, icono: icono(b.icono), texto: t(b.texto, 200) }
        case 'registro_rapido':
            return { tipo: b.tipo, campo: t(b.campo, 40) || 'Tu nombre', boton: t(b.boton, 60) || 'Continuar', mensaje: t(b.mensaje, 300) || 'Hola! Soy {nombre}.', nota: t(b.nota, 120) }
        case 'confianza':
            return { tipo: b.tipo, items: (Array.isArray(b.items) ? b.items : []).map((i) => ({ icono: icono(i?.icono), texto: t(i?.texto, 40) })).filter((i) => i.texto).slice(0, 4) }
        case 'pie':
            return { tipo: b.tipo, texto: t(b.texto, 300) }
        default:
            return null
    }
}
const icono = (v) => (ICONOS.includes(v) ? v : 'check')
function limpiarSeo(s) {
    return {
        titulo: t(s?.titulo, 120),
        descripcion: t(s?.descripcion, 300),
        imagen: archivo(s?.imagen),
        favicon: archivo(s?.favicon),
        consentimiento: !!s?.consentimiento,
        politica: urlSegura(s?.politica),
    }
}
function limpiarDiseno(d, actual = {}) {
    return {
        bloques: Array.isArray(d?.bloques) ? d.bloques.map(limpiarBloque).filter(Boolean).slice(0, 40) : actual.bloques ?? [],
        color: COLOR_OK.test(d?.color ?? '') ? d.color : actual.color ?? '#7c3aed',
        tema: d?.tema === 'claro' ? 'claro' : d?.tema === 'oscuro' ? 'oscuro' : actual.tema ?? 'oscuro',
        seo: d?.seo ? limpiarSeo(d.seo) : actual.seo ?? limpiarSeo({}),
    }
}

export function slugDe(textoBase) {
    return (
        String(textoBase ?? '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 50) || 'pagina'
    )
}
function slugLibre(base, excepto = 0) {
    let slug = slugDe(base)
    let n = 2
    while (db.prepare('SELECT 1 FROM landings WHERE slug = ? AND id != ?').get(slug, excepto)) slug = slugDe(base).slice(0, 45) + '-' + n++
    return slug
}

/** Versión publicada (la que ven los clientes). */
function disenoPublicado(l) {
    return limpiarDiseno({ bloques: JSON.parse(l.bloques || '[]'), color: l.color, tema: l.tema || 'oscuro', seo: JSON.parse(l.seo || '{}') })
}
/** Borrador del editor (si no hay, es igual a la publicada). */
function disenoBorrador(l) {
    if (!l.borrador) return disenoPublicado(l)
    try {
        return limpiarDiseno(JSON.parse(l.borrador), disenoPublicado(l))
    } catch {
        return disenoPublicado(l)
    }
}

function estadisticas(l) {
    const registros = db.prepare('SELECT COUNT(*) AS n FROM contactos WHERE landing_id = ?').get(l.id).n
    const conversaciones = db.prepare("SELECT COUNT(*) AS n FROM landing_clics WHERE landing_id = ? AND usado IS NOT NULL AND tipo = 'clic'").get(l.id).n
    const compras = db
        .prepare("SELECT COUNT(DISTINCT v.numero) AS compradores, COALESCE(SUM(v.monto), 0) AS valor FROM ventas v JOIN contactos c ON c.numero = v.numero WHERE c.landing_id = ? AND v.estado = 'confirmada'")
        .get(l.id)
    const eventos = db.prepare("SELECT SUM(estado = 'enviado') AS enviados, SUM(estado = 'error') AS errores FROM capi_eventos WHERE landing_id = ?").get(l.id)
    return { visitas: l.visitas, clics: l.clics, conversaciones, registros, compradores: compras.compradores, valor: compras.valor, eventosEnviados: eventos.enviados ?? 0, eventosError: eventos.errores ?? 0 }
}

function filaLanding(l, detalle = false) {
    const base = {
        id: l.id,
        nombre: l.nombre,
        slug: l.slug,
        estado: l.estado,
        archivada: !!l.archivada,
        plantilla: l.plantilla,
        version: l.version,
        publicadaEn: l.publicada_en,
        cambiosSinPublicar: l.estado === 'publicada' && JSON.stringify(disenoBorrador(l)) !== JSON.stringify(disenoPublicado(l)),
        pixelId: l.pixel_id,
        meta: metaPublica(l),
        tema: l.tema,
        color: l.color,
        creado: l.creado,
        actualizado: l.actualizado,
        ...estadisticas(l),
    }
    if (detalle) base.borrador = disenoBorrador(l)
    return base
}

/* ---------- Página pública ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const parrafos = (s) =>
    esc(s)
        .split(/\n{2,}/)
        .map((p) => '<p>' + p.replace(/\n/g, '<br>') + '</p>')
        .join('')

function numeroWhatsapp() {
    return normalizarNumero(ajustesGenerales().whatsappNumero) || normalizarNumero(estadoWhatsapp().telefono) || ''
}

/* Íconos de línea (SVG), sin depender de nada externo */
const TRAZOS = {
    regalo: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v9H5v-9M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>',
    rayo: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
    estrella: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    escudo: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    soporte: '<path d="M3 14v-2a9 9 0 0 1 18 0v2"/><path d="M21 15a2 2 0 0 1-2 2h-1v-6h1a2 2 0 0 1 2 2zM3 15a2 2 0 0 0 2 2h1v-6H5a2 2 0 0 0-2 2z"/>',
    reloj: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    camion: '<path d="M1 4h14v12H1zM15 9h4l3 3v4h-7"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    candado: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    corazon: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>',
    etiqueta: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z"/><circle cx="7" cy="7" r="1.5"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z"/>',
}
const svgIcono = (n) => '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (TRAZOS[n] || TRAZOS.check) + '</svg>'
/** *palabra* → resaltada con el color; **texto** → negrita. Primero se escapa todo. */
const resaltar = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<span class="resalte">$1</span>')

function renderBloque(b, i, slug) {
    const img = (id, alt) => (id ? '<img src="/archivos/' + esc(id) + '" alt="' + esc(alt) + '" loading="lazy">' : '')
    const aWa = (txt, clase, evento) => '<a class="btn ' + clase + '" data-evento="' + evento + '" href="/w/' + esc(slug) + '?b=' + i + '" rel="noopener">' + esc(txt) + '</a>'
    switch (b.tipo) {
        case 'encabezado': {
            let boton = ''
            if (b.boton) {
                if (b.accion === 'formulario') boton = '<a class="btn primario" href="#formulario">' + esc(b.boton) + '</a>'
                else if (b.accion === 'url' && b.url) boton = '<a class="btn primario" data-evento="ViewContent" href="' + esc(b.url) + '" target="_blank" rel="noopener">' + esc(b.boton) + '</a>'
                else boton = aWa(b.boton, 'primario', 'Contact')
            }
            return '<header class="hero">' + img(b.imagen, b.titulo) + (b.etiqueta ? '<span class="pastilla">' + esc(b.etiqueta) + '</span>' : '') + '<h1>' + resaltar(b.titulo) + '</h1>' + (b.subtitulo ? '<p class="sub">' + esc(b.subtitulo) + '</p>' : '') + boton + '</header>'
        }
        case 'texto':
            return '<section class="txt">' + parrafos(b.texto) + '</section>'
        case 'imagen':
            return b.imagen ? '<figure>' + img(b.imagen, b.alt) + '</figure>' : ''
        case 'video': {
            const src = videoEmbed(b.url)
            return src
                ? '<section class="video">' + (b.titulo ? '<h2>' + esc(b.titulo) + '</h2>' : '') + '<div class="marco"><iframe src="' + esc(src) + '" title="' + esc(b.titulo || 'Video') + '" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div></section>'
                : ''
        }
        case 'lista':
            return '<section class="card">' + (b.titulo ? '<h2>' + esc(b.titulo) + '</h2>' : '') + '<ul class="beneficios">' + b.items.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul></section>'
        case 'testimonio':
            return '<blockquote class="card">“' + esc(b.texto) + '”' + (b.autor ? '<cite>— ' + esc(b.autor) + '</cite>' : '') + '</blockquote>'
        case 'preguntas':
            return '<section class="card"><h2>Preguntas frecuentes</h2>' + b.items.map((x) => '<details><summary>' + esc(x.p) + '</summary>' + parrafos(x.r) + '</details>').join('') + '</section>'
        case 'formulario':
            return (
                '<section class="card" id="formulario"><form class="registro" data-bloque="' + i + '" novalidate>' +
                (b.titulo ? '<h2>' + esc(b.titulo) + '</h2>' : '') +
                '<label>Nombre<input name="nombre" autocomplete="name" maxlength="80" required></label>' +
                '<label>WhatsApp (con código de área)<input name="telefono" type="tel" autocomplete="tel" maxlength="25" required placeholder="11 2233 4455"></label>' +
                (b.pedirEmail ? '<label>Email<input name="email" type="email" autocomplete="email" maxlength="120"></label>' : '') +
                '<label class="hp" aria-hidden="true">No completar<input name="sitio" tabindex="-1" autocomplete="off"></label>' +
                '<label class="check"><input type="checkbox" name="consentimiento" value="1" required> Acepto que me contacten por WhatsApp.</label>' +
                '<button class="btn primario" type="submit">' + esc(b.boton) + '</button>' +
                '<p class="estado" role="status"></p>' +
                '<p class="ok" hidden>' + esc(b.mensajeExito) + '</p>' +
                '</form></section>'
            )
        case 'boton_whatsapp':
            return '<p class="centro">' + aWa(b.texto, 'wa', 'Contact') + '</p>'
        case 'boton_compra':
            return '<p class="centro">' + (b.url ? '<a class="btn primario" data-evento="InitiateCheckout" href="' + esc(b.url) + '" target="_blank" rel="noopener">' + esc(b.texto) + '</a>' : aWa(b.texto, 'primario', 'InitiateCheckout')) + '</p>'
        case 'producto':
            return (
                '<section class="card producto">' + img(b.imagen, b.nombre) + '<div><h2>' + esc(b.nombre) + '</h2>' +
                (b.precio ? '<p class="precio">' + esc(b.precio) + '</p>' : '') + parrafos(b.descripcion) +
                (b.url ? '<a class="btn primario" data-evento="InitiateCheckout" href="' + esc(b.url) + '" target="_blank" rel="noopener">' + esc(b.boton) + '</a>' : aWa(b.boton, 'wa', 'InitiateCheckout')) +
                '</div></section>'
            )
        case 'destacado':
            return '<div class="destacado">' + svgIcono(b.icono) + '<p>' + resaltar(b.texto) + '</p></div>'
        case 'registro_rapido':
            return (
                '<form class="rapido" data-bloque="' + i + '" action="/w/' + esc(slug) + '" method="get" novalidate>' +
                '<input type="hidden" name="b" value="' + i + '">' +
                '<input name="n" maxlength="60" autocomplete="given-name" required placeholder="' + esc(b.campo) + '" aria-label="' + esc(b.campo) + '">' +
                '<button class="btn primario" type="submit">' + esc(b.boton) + '</button>' +
                '<p class="estado" role="status"></p>' +
                (b.nota ? '<p class="nota">' + svgIcono('candado') + esc(b.nota) + '</p>' : '') +
                '</form>'
            )
        case 'confianza':
            return '<div class="confianza">' + b.items.map((x) => '<div>' + svgIcono(x.icono) + '<b>' + esc(x.texto) + '</b></div>').join('') + '</div>'
        case 'pie':
            return '<footer class="pie">' + esc(b.texto) + '</footer>'
        default:
            return ''
    }
}

const SCRIPT_PIXEL = (pixel, eventoVisita) =>
    "!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','" +
    pixel +
    "');fbq('track','PageView',{},{eventID:" +
    JSON.stringify(eventoVisita || '') +
    '});'

function paginaLanding(l, d, nonce, { vistaPrevia, origen, eventoVisita }) {
    const color = COLOR_OK.test(d.color) ? d.color : '#7c3aed'
    const pixel = /^\d{5,20}$/.test(l.pixel_id) && !vistaPrevia ? l.pixel_id : ''
    const negocio = ajustesGenerales().nombre
    const seo = d.seo || {}
    const titulo = seo.titulo || d.bloques.find((b) => b.titulo)?.titulo || l.nombre
    const oscuro = d.tema !== 'claro'
    const tieneVideo = d.bloques.some((b) => b.tipo === 'video' && videoEmbed(b.url))
    const eventoRegistro = metaDe(l).eventoRegistro
    const consentir = !!(pixel && seo.consentimiento)
    const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(titulo)}</title>
${seo.descripcion ? `<meta name="description" content="${esc(seo.descripcion)}"><meta property="og:description" content="${esc(seo.descripcion)}">` : ''}
<meta property="og:title" content="${esc(titulo)}">
${seo.imagen ? `<meta property="og:image" content="${esc(origen + '/archivos/' + seo.imagen)}">` : ''}
${seo.favicon ? `<link rel="icon" href="/archivos/${esc(seo.favicon)}">` : ''}
<meta name="robots" content="${vistaPrevia ? 'noindex' : 'index'}">
<style nonce="${nonce}">
:root{--c:${color};--bg:${oscuro ? '#0b0b14' : '#f6f7fb'};--card:${oscuro ? 'rgba(255,255,255,.05)' : '#fff'};--borde:${oscuro ? 'rgba(255,255,255,.09)' : '#e7e8ee'};--txt:${oscuro ? '#f5f5fa' : '#141a22'};--sub:${oscuro ? '#b9bccb' : '#4b5563'};--input:${oscuro ? 'rgba(255,255,255,.06)' : '#fff'}}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:var(--bg);${oscuro ? 'background-image:radial-gradient(ellipse at top,color-mix(in srgb,var(--c) 22%,transparent),transparent 60%);' : ''}background-repeat:no-repeat;color:var(--txt);line-height:1.55;min-height:100vh}
main{max-width:680px;margin:0 auto;padding:40px 20px 30px}h1{font-size:clamp(30px,7vw,42px);line-height:1.12;margin:10px 0 12px;letter-spacing:-.5px}h2{font-size:21px;margin:0 0 14px}
.hero{text-align:center;padding:26px 0 10px}.hero img{max-width:100%;border-radius:18px;margin-bottom:16px}.sub{font-size:18px;color:var(--sub);margin:0 auto 24px;max-width:520px}
.card{background:var(--card);border:1px solid var(--borde);border-radius:20px;padding:24px;margin:20px 0;${oscuro ? '' : 'box-shadow:0 4px 20px rgba(0,0,0,.05);'}}
figure{margin:20px 0}figure img,.producto img{width:100%;border-radius:16px;display:block}.producto img{margin-bottom:16px}
.txt{font-size:17px;color:var(--sub)}.centro{text-align:center;margin:22px 0}
.btn{display:inline-block;border:0;border-radius:999px;padding:16px 30px;font-size:17px;font-weight:700;text-decoration:none;cursor:pointer;text-align:center;transition:transform .12s,filter .12s;max-width:100%}
.pastilla{display:inline-flex;align-items:center;gap:8px;padding:7px 16px;border-radius:999px;border:1px solid color-mix(in srgb,var(--c) 45%,transparent);background:color-mix(in srgb,var(--c) 14%,transparent);font-size:12px;font-weight:800;letter-spacing:2px;text-transform:uppercase}.pastilla:before{content:"";width:7px;height:7px;border-radius:50%;background:var(--c)}
.resalte{background:linear-gradient(90deg,var(--c),color-mix(in srgb,var(--c) 50%,#ec4899));-webkit-background-clip:text;background-clip:text;color:transparent}
.ico{width:22px;height:22px;flex:none}
.destacado{display:flex;gap:14px;align-items:center;padding:16px 18px;margin:18px 0;border-radius:16px;border:1px solid rgba(234,179,8,.35);background:rgba(234,179,8,.08);color:${oscuro ? '#fcd34d' : '#92400e'}}.destacado p{margin:0;flex:1;text-align:center;font-weight:600}
form.rapido{margin:18px 0}form.rapido input{margin:0 0 12px;padding:17px 18px;border-radius:16px;font-size:17px}form.rapido .btn{width:100%}form.rapido .estado{min-height:0;margin:8px 0 0;text-align:center}form.rapido .estado:empty{display:none}
.nota{display:flex;gap:6px;align-items:center;justify-content:center;color:var(--sub);font-size:14px;margin:12px 0 0}.nota .ico{width:15px;height:15px}
.confianza{display:grid;grid-template-columns:repeat(auto-fit,minmax(0,1fr));gap:10px;margin:22px 0}.confianza div{display:flex;flex-direction:column;align-items:center;gap:8px;text-align:center;padding:18px 8px;border-radius:16px;border:1px solid var(--borde);background:var(--card);font-size:14px}.confianza .ico{color:var(--c)}
.btn:hover{transform:translateY(-1px);filter:brightness(1.08)}.btn.primario{background:linear-gradient(90deg,var(--c),color-mix(in srgb,var(--c) 60%,#ec4899));color:#fff;box-shadow:0 8px 24px color-mix(in srgb,var(--c) 40%,transparent)}
.btn.wa{background:#3ecf6a;color:#06210f;box-shadow:0 8px 24px rgba(62,207,106,.3)}form .btn,.producto .btn{width:100%}
.beneficios{list-style:none;padding:0;margin:0;display:grid;gap:10px}.beneficios li{padding-left:32px;position:relative}.beneficios li:before{content:"✓";position:absolute;left:0;top:0;width:22px;height:22px;border-radius:50%;background:color-mix(in srgb,var(--c) 25%,transparent);color:var(--c);font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center}
.precio{font-size:28px;font-weight:800;color:var(--c);margin:4px 0 8px}
label{display:block;font-weight:600;font-size:14px;margin:12px 0}input{display:block;width:100%;margin-top:6px;padding:13px 14px;border:1px solid var(--borde);border-radius:12px;font-size:16px;background:var(--input);color:var(--txt)}
.check{display:flex;gap:8px;align-items:flex-start;font-weight:400;color:var(--sub)}.check input{width:auto;margin-top:3px}.hp{position:absolute;left:-9999px}
.estado{color:#f04438;min-height:20px}.ok{background:rgba(18,183,106,.15);color:#12b76a;padding:14px;border-radius:12px;font-weight:600}
blockquote{font-size:18px;font-style:italic;margin:20px 0}cite{display:block;margin-top:10px;font-style:normal;color:var(--sub);font-size:14px}
details{border-top:1px solid var(--borde);padding:12px 0}details:first-of-type{border-top:0}summary{font-weight:600;cursor:pointer}details p{color:var(--sub);margin:8px 0 0}
.video .marco{position:relative;padding-top:56.25%;border-radius:16px;overflow:hidden;background:#000}.video iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.pie{text-align:center;color:var(--sub);font-size:13px;padding:30px 0 10px;opacity:.8}
.aviso{background:#fef0c7;color:#93370d;text-align:center;padding:8px;font-size:13px}
.cookies{position:fixed;left:12px;right:12px;bottom:12px;max-width:560px;margin:0 auto;background:${oscuro ? '#1b1b28' : '#fff'};border:1px solid var(--borde);border-radius:16px;padding:14px 16px;font-size:14px;color:var(--sub);box-shadow:0 10px 40px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.cookies p{margin:0;flex:1;min-width:200px}.cookies a{color:var(--c)}.cookies button{border:0;border-radius:999px;padding:9px 16px;font-weight:700;cursor:pointer}.cookies .si{background:var(--c);color:#fff}.cookies .no{background:transparent;color:var(--sub);border:1px solid var(--borde)}
[hidden]{display:none!important}
</style>
</head><body>${vistaPrevia ? '<div class="aviso">Vista previa: así se va a ver cuando la publiques.</div>' : ''}<main>
${d.bloques.map((b, i) => renderBloque(b, i, l.slug)).join('\n')}
${d.bloques.some((b) => b.tipo === 'pie') ? '' : '<footer class="pie">' + esc(negocio) + '</footer>'}
</main>
${consentir ? `<div class="cookies" id="cookies" hidden><p>Usamos cookies de Meta para medir nuestros anuncios.${seo.politica ? ` <a href="${esc(seo.politica)}" target="_blank" rel="noopener">Política de privacidad</a>` : ''}</p><button class="no" type="button">Rechazar</button><button class="si" type="button">Aceptar</button></div>` : ''}
<script nonce="${nonce}">
(function(){
  var PIXEL = ${JSON.stringify(pixel)}, CONSENTIR = ${consentir ? 'true' : 'false'}, REGISTRO = ${JSON.stringify(eventoRegistro)};
  function cargar(){ ${pixel ? SCRIPT_PIXEL(pixel, eventoVisita) : ''} }
  if (PIXEL) {
    var c = null; try { c = localStorage.getItem('consentimiento_pixel'); } catch (e) {}
    if (!CONSENTIR || c === 'si') cargar();
    else if (c !== 'no') {
      var caja = document.getElementById('cookies'); caja.hidden = false;
      caja.querySelector('.si').onclick = function(){ try { localStorage.setItem('consentimiento_pixel','si'); } catch (e) {} caja.hidden = true; cargar(); };
      caja.querySelector('.no').onclick = function(){ try { localStorage.setItem('consentimiento_pixel','no'); } catch (e) {} caja.hidden = true; };
    }
  }
  function ev(n,d,id){ if (window.fbq) fbq('track', n, d||{}, id ? { eventID: id } : undefined); }
  document.querySelectorAll('[data-evento]').forEach(function(a){ a.addEventListener('click', function(){ ev(a.getAttribute('data-evento')); }); });
  document.querySelectorAll('form.rapido').forEach(function(f){
    f.addEventListener('submit', function(e){
      var n = f.querySelector('input[name=n]');
      if (!n.value.trim()) { e.preventDefault(); f.querySelector('.estado').textContent = 'Completá este dato para seguir.'; n.focus(); return; }
      ev('Contact');
    });
  });
  document.querySelectorAll('form.registro').forEach(function(f){
    f.addEventListener('submit', function(e){
      e.preventDefault();
      var est = f.querySelector('.estado'), btn = f.querySelector('button');
      est.textContent = '';
      var d = { bloque: f.getAttribute('data-bloque') };
      new FormData(f).forEach(function(v,k){ d[k] = v; });
      if (!d.nombre || !d.telefono) { est.textContent = 'Completá tu nombre y tu WhatsApp.'; return; }
      if (!d.consentimiento) { est.textContent = 'Marcá la casilla para que podamos contactarte.'; return; }
      btn.disabled = true;
      fetch(location.pathname.replace(/\\/$/, '') + '/registro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
        .then(function(r){ return r.json().then(function(j){ return { ok: r.ok, j: j }; }); })
        .then(function(x){
          btn.disabled = false;
          if (!x.ok) { est.textContent = x.j.error || 'No se pudo enviar. Probá de nuevo.'; return; }
          ev(REGISTRO, {}, x.j.eventId);
          Array.prototype.forEach.call(f.querySelectorAll('label,button,h2'), function(n){ n.hidden = true; });
          f.querySelector('.ok').hidden = false;
        })
        .catch(function(){ btn.disabled = false; est.textContent = 'No se pudo enviar. Revisá tu conexión.'; });
    });
  });
})();
</script></body></html>`
    return { html, pixel: !!pixel, video: tieneVideo }
}

function enviarPagina(res, { html, pixel, video }, nonce, vistaPrevia) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    const fb = pixel ? ' https://connect.facebook.net' : ''
    res.setHeader(
        'Content-Security-Policy',
        `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'${fb}; img-src 'self' data:${pixel ? ' https://www.facebook.com' : ''}; connect-src 'self'${pixel ? ' https://www.facebook.com https://connect.facebook.net' : ''}; frame-src ${video ? 'https://www.youtube-nocookie.com https://player.vimeo.com' : "'none'"}; form-action 'self'; base-uri 'none'; frame-ancestors ${vistaPrevia ? "'self'" : "'none'"}`
    )
    res.end(html)
}

function paginaError(res, codigo, mensaje) {
    res.statusCode = codigo
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>No disponible</title><p style="font-family:sans-serif;text-align:center;margin-top:60px">' + esc(mensaje) + '</p>')
}

/* ---------- Límite de registros por IP ---------- */
const registrosIp = new Map()
function limiteRegistro(ip) {
    const ahoraMs = Date.now()
    const lista = (registrosIp.get(ip) ?? []).filter((x) => ahoraMs - x < 3600 * 1000)
    lista.push(ahoraMs)
    registrosIp.set(ip, lista)
    if (registrosIp.size > 5000) registrosIp.clear()
    return lista.length > 10
}

/** Acepta números argentinos escritos como en el día a día (011 15..., 11 ..., +54 9 ...). */
export function normalizarTelefonoAr(valor) {
    let n = String(valor ?? '').replace(/\D/g, '')
    if (!n) return null
    if (n.startsWith('00')) n = n.slice(2)
    if (n.startsWith('54')) {
        n = n.slice(2)
        if (n.startsWith('9')) n = n.slice(1)
    }
    if (n.startsWith('0')) n = n.slice(1)
    for (const largo of [2, 3, 4]) {
        if (n.length === 12 && n.slice(largo, largo + 2) === '15') {
            n = n.slice(0, largo) + n.slice(largo + 2)
            break
        }
    }
    if (n.length === 10) return '549' + n
    return normalizarNumero(valor)
}

const origenDe = (req) => (req.headers['x-forwarded-proto'] === 'https' ? 'https://' : 'http://') + String(req.headers.host ?? '')
const landingPorId = (id) => db.prepare('SELECT * FROM landings WHERE id = ?').get(Number(id))

/* ================================================================== */
export function montarLandings(server) {
    server.get(
        '/crm/api/landings',
        ruta((req, res) => {
            const landings = db.prepare('SELECT * FROM landings ORDER BY archivada, actualizado DESC').all().map((l) => filaLanding(l))
            const plantillas = Object.entries(PLANTILLAS).map(([id, p]) => ({ id, nombre: p.nombre }))
            json(res, { landings, plantillas, whatsapp: numeroWhatsapp(), origen: origenDe(req) })
        })
    )

    server.get(
        '/crm/api/landing',
        ruta((req, res) => {
            const l = landingPorId(parametro(req, 'id'))
            if (!l) return json(res, { error: 'Esa landing no existe.' }, 404)
            json(res, { landing: filaLanding(l, true), whatsapp: numeroWhatsapp(), origen: origenDe(req) })
        })
    )

    // Crear (desde plantilla) o duplicar
    server.post(
        '/crm/api/landings',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const nombre = texto(d.nombre, 80)
                if (!nombre) return json(res, { error: 'Poné un nombre a la landing.' }, 400)
                let diseno
                let plantilla = PLANTILLAS[d.plantilla] ? d.plantilla : 'blanco'
                let pixel = ''
                let meta = '{}'
                if (d.duplicarDe) {
                    const origen = landingPorId(d.duplicarDe)
                    if (!origen) return json(res, { error: 'La landing a duplicar no existe.' }, 404)
                    diseno = disenoBorrador(origen)
                    plantilla = origen.plantilla
                    pixel = origen.pixel_id
                    meta = JSON.stringify({ ...metaDe(origen), activo: false })
                } else {
                    const p = PLANTILLAS[plantilla]
                    diseno = limpiarDiseno({ bloques: p.bloques, tema: p.tema, color: '#7c3aed', seo: {} })
                }
                const r = db
                    .prepare('INSERT INTO landings (nombre, slug, plantilla, bloques, color, tema, seo, borrador, pixel_id, meta, creado, actualizado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
                    .run(nombre, slugLibre(nombre), plantilla, JSON.stringify(diseno.bloques), diseno.color, diseno.tema, JSON.stringify(diseno.seo), JSON.stringify(diseno), pixel, meta, ahora(), ahora())
                registrarEvento(usuario, 'landing_creada', { detalle: { nombre } })
                json(res, { ok: true, landing: filaLanding(landingPorId(r.lastInsertRowid), true) })
            },
            { accion: true, rol: 'admin' }
        )
    )

    // Guardar el borrador (diseño) y el nombre/dirección
    server.post(
        '/crm/api/landing/guardar',
        ruta(
            (req, res) => {
                const d = cuerpo(req)
                const l = landingPorId(d.id)
                if (!l) return json(res, { error: 'Esa landing no existe.' }, 404)
                const nombre = texto(d.nombre, 80) || l.nombre
                const slug = d.slug !== undefined ? slugDe(d.slug) : l.slug
                if (db.prepare('SELECT 1 FROM landings WHERE slug = ? AND id != ?').get(slug, l.id)) return json(res, { error: 'Esa dirección ya la usa otra landing.' }, 400)
                const diseno = limpiarDiseno(d.borrador ?? {}, disenoBorrador(l))
                db.prepare('UPDATE landings SET nombre = ?, slug = ?, borrador = ?, actualizado = ? WHERE id = ?').run(nombre, slug, JSON.stringify(diseno), ahora(), l.id)
                json(res, { ok: true, landing: filaLanding(landingPorId(l.id), true) })
            },
            { accion: true, rol: 'admin' }
        )
    )

    // Publicar el borrador / volver a borrador / archivar / restaurar
    server.post(
        '/crm/api/landing/estado',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const l = landingPorId(d.id)
                if (!l) return json(res, { error: 'Esa landing no existe.' }, 404)
                if (d.accion === 'publicar') {
                    const x = disenoBorrador(l)
                    if (!x.bloques.length) return json(res, { error: 'La landing no tiene bloques.' }, 400)
                    db.prepare("UPDATE landings SET bloques = ?, color = ?, tema = ?, seo = ?, borrador = ?, estado = 'publicada', archivada = 0, version = version + 1, publicada_en = ?, actualizado = ? WHERE id = ?").run(
                        JSON.stringify(x.bloques), x.color, x.tema, JSON.stringify(x.seo), JSON.stringify(x), ahora(), ahora(), l.id
                    )
                } else if (d.accion === 'despublicar') {
                    db.prepare("UPDATE landings SET estado = 'borrador', actualizado = ? WHERE id = ?").run(ahora(), l.id)
                } else if (d.accion === 'archivar' || d.accion === 'restaurar') {
                    db.prepare('UPDATE landings SET archivada = ?, actualizado = ? WHERE id = ?').run(d.accion === 'archivar' ? 1 : 0, ahora(), l.id)
                } else return json(res, { error: 'Acción desconocida.' }, 400)
                registrarEvento(usuario, 'landing_' + d.accion, { detalle: { id: l.id, nombre: l.nombre } })
                json(res, { ok: true, landing: filaLanding(landingPorId(l.id), true) })
            },
            { accion: true, rol: 'admin' }
        )
    )

    // Eliminar (en cualquier estado). Los contactos que llegaron por ella se conservan.
    server.post(
        '/crm/api/landings/eliminar',
        ruta(
            (req, res, usuario) => {
                const l = landingPorId(parametro(req, 'id'))
                if (!l) return json(res, { error: 'Esa landing no existe.' }, 404)
                db.exec('BEGIN')
                try {
                    db.prepare('UPDATE contactos SET landing_id = NULL WHERE landing_id = ?').run(l.id)
                    db.prepare('DELETE FROM landing_clics WHERE landing_id = ?').run(l.id)
                    db.prepare('DELETE FROM capi_eventos WHERE landing_id = ?').run(l.id)
                    db.prepare('DELETE FROM landings WHERE id = ?').run(l.id)
                    db.exec('COMMIT')
                } catch (e) {
                    db.exec('ROLLBACK')
                    throw e
                }
                registrarEvento(usuario, 'landing_eliminada', { detalle: { nombre: l.nombre } })
                json(res, { ok: true })
            },
            { accion: true, rol: 'admin' }
        )
    )

    /* ----- Meta: Pixel + Conversions API ----- */
    server.post(
        '/crm/api/landing/meta',
        ruta(
            (req, res, usuario) => {
                const d = cuerpo(req)
                const l = landingPorId(d.id)
                if (!l) return json(res, { error: 'Esa landing no existe.' }, 404)
                const pixel = d.pixelId === undefined ? l.pixel_id : String(d.pixelId).replace(/\D/g, '').slice(0, 20)
                if (pixel && pixel.length < 5) return json(res, { error: 'El Pixel ID son solo números (normalmente 15 o 16).' }, 400)
                const actual = metaDe(l)
                const tokenNuevo = texto(d.token, 600)
                if (tokenNuevo && !/^[A-Za-z0-9_\-|.]{20,}$/.test(tokenNuevo)) return json(res, { error: 'El token no parece válido. Copialo completo desde el Administrador de eventos de Meta.' }, 400)
                const meta = {
                    token: d.quitarToken ? '' : tokenNuevo || actual.token,
                    // Lo que no se manda, queda como estaba
                    testCode: d.testCode !== undefined ? texto(d.testCode, 40) : actual.testCode,
                    activo: d.activo !== undefined ? !!d.activo : actual.activo,
                    objetivo: d.objetivo === undefined ? actual.objetivo : d.objetivo === 'valor' ? 'valor' : 'ventas',
                    moneda: d.moneda === undefined ? actual.moneda : d.moneda === 'USD' ? 'USD' : 'ARS',
                    eventoRegistro: d.eventoRegistro === undefined ? actual.eventoRegistro : d.eventoRegistro === 'CompleteRegistration' ? 'CompleteRegistration' : 'Lead',
                    mensaje: texto(d.mensaje, 300) || actual.mensaje,
                    eventos: d.eventos && typeof d.eventos === 'object' ? Object.fromEntries(EVENTOS.map((e) => [e, d.eventos[e] !== undefined ? !!d.eventos[e] : actual.eventos[e]])) : actual.eventos,
                }
                if (meta.activo && (!pixel || !meta.token)) return json(res, { error: 'Para activar el envío cargá el Pixel ID y el token.' }, 400)
                db.prepare('UPDATE landings SET pixel_id = ?, meta = ?, actualizado = ? WHERE id = ?').run(pixel, JSON.stringify(meta), ahora(), l.id)
                registrarEvento(usuario, 'landing_meta', { detalle: { nombre: l.nombre, pixel: pixel ? '…' + pixel.slice(-4) : '', activo: meta.activo, tokenCambiado: !!tokenNuevo || !!d.quitarToken } })
                json(res, { ok: true, landing: filaLanding(landingPorId(l.id), true) })
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.post(
        '/crm/api/landing/validar-meta',
        ruta(
            async (req, res) => {
                const l = landingPorId(cuerpo(req).id)
                if (!l) return json(res, { error: 'Esa landing no existe.' }, 404)
                const r = await validarConexion(l.pixel_id, metaDe(l).token)
                if (!r.ok) return json(res, { error: r.error }, 400)
                json(res, { ok: true, nombre: r.nombre })
            },
            { accion: true, rol: 'admin' }
        )
    )
    server.get(
        '/crm/api/landing/eventos',
        ruta(
            (req, res) => {
                const id = Number(parametro(req, 'id'))
                const eventos = db.prepare('SELECT * FROM capi_eventos WHERE landing_id = ? ORDER BY id DESC LIMIT 300').all(id)
                const clics = db.prepare("SELECT codigo, fecha, numero, usado FROM landing_clics WHERE landing_id = ? AND tipo = 'clic' ORDER BY fecha DESC LIMIT 300").all(id)
                json(res, { eventos, clics })
            },
            { rol: 'admin' }
        )
    )

    // Leads que llegaron por landings (formulario o enlace del anuncio)
    server.get(
        '/crm/api/leads',
        ruta((req, res) => {
            sincronizarContactos()
            const landingId = Number(parametro(req, 'landing')) || null
            const filas = db
                .prepare(`SELECT c.*, l.nombre AS landing FROM contactos c LEFT JOIN landings l ON l.id = c.landing_id WHERE (c.origen = 'landing' OR c.landing_id IS NOT NULL) ${landingId ? 'AND c.landing_id = ?' : ''} ORDER BY c.creado DESC LIMIT 1000`)
                .all(...(landingId ? [landingId] : []))
            json(res, {
                leads: filas.map((f) => ({ numero: f.numero, nombre: f.nombre, email: f.email, etapa: f.etapa, optIn: !!f.opt_in, landing: f.landing ?? '(eliminada)', creado: f.creado })),
            })
        })
    )

    /* ----- Página pública ----- */
    server.get('/p/:slug', (req, res) => {
        const l = db.prepare('SELECT * FROM landings WHERE slug = ?').get(String(req.params?.slug ?? ''))
        const url = new URL(req.url, 'http://x')
        const equipo = !!usuarioActual(req)
        const pideBorrador = url.searchParams.get('vista') === 'borrador' && equipo
        if (!l || ((l.estado !== 'publicada' || l.archivada) && !equipo)) return paginaError(res, 404, 'Esta página no existe o ya no está disponible.')
        const vistaPrevia = pideBorrador || l.estado !== 'publicada' || !!l.archivada
        if (!vistaPrevia && !equipo) db.prepare('UPDATE landings SET visitas = visitas + 1 WHERE id = ?').run(l.id)
        const nonce = crypto.randomBytes(16).toString('base64')
        const diseno = pideBorrador ? disenoBorrador(l) : disenoPublicado(l)
        const eventoVisita = nuevoEventId()
        // PageView también desde el servidor (mismo eventID que el Pixel: Meta lo cuenta una vez).
        // Si la página pide consentimiento, solo lo manda el navegador cuando la persona acepta.
        if (!vistaPrevia && !equipo && !diseno.seo?.consentimiento) {
            const ck = cookies(req)
            avisarVisita(l, { eventId: eventoVisita, ip: ipDe(req), ua: String(req.headers['user-agent'] ?? ''), fbc: fbcDe(req, url), fbp: ck._fbp || '', url: origenDe(req) + '/p/' + l.slug })
        }
        enviarPagina(res, paginaLanding(l, diseno, nonce, { vistaPrevia, origen: origenDe(req), eventoVisita }), nonce, vistaPrevia)
    })

    // Enlace para el anuncio y botones de WhatsApp: registra el clic y abre WhatsApp con un código
    server.get('/w/:slug', (req, res) => {
        const l = db.prepare('SELECT * FROM landings WHERE slug = ? AND archivada = 0').get(String(req.params?.slug ?? ''))
        if (!l) return paginaError(res, 404, 'Este enlace ya no está disponible.')
        const numero = numeroWhatsapp()
        if (!numero) return paginaError(res, 503, 'Por ahora no podemos abrir el chat. Probá más tarde.')
        const url = new URL(req.url, 'http://x')
        const m = metaDe(l)
        const b = url.searchParams.get('b')
        const bloque = b !== null && /^\d+$/.test(b) ? JSON.parse(l.bloques || '[]')[Number(b)] : null
        const nombreVisitante = texto(url.searchParams.get('n'), 60).replace(/[\[\]#]/g, '')
        let mensajeBase = (bloque?.mensaje || (bloque?.tipo === 'producto' ? 'Hola! Quiero comprar: ' + bloque.nombre : '') || m.mensaje || 'Hola!').slice(0, 300)
        mensajeBase = mensajeBase.replace(/\{nombre\}/g, nombreVisitante).replace(/\s+([.,!?])/g, '$1').replace(/\s{2,}/g, ' ')
        const codigo = nuevoCodigo()
        const ck = cookies(req)
        db.prepare('INSERT INTO landing_clics (codigo, landing_id, fecha, fbc, fbp, ip, ua, origen_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
            codigo, l.id, ahora(), fbcDe(req, url), String(ck._fbp ?? '').slice(0, 200), ipDe(req), String(req.headers['user-agent'] ?? '').slice(0, 300), (origenDe(req) + '/p/' + l.slug).slice(0, 300)
        )
        const eventoVisita = nuevoEventId()
        if (!usuarioActual(req)) {
            db.prepare('UPDATE landings SET clics = clics + 1 WHERE id = ?').run(l.id)
            if (!JSON.parse(l.seo || '{}').consentimiento)
                avisarVisita(l, { eventId: eventoVisita, ip: ipDe(req), ua: String(req.headers['user-agent'] ?? ''), fbc: fbcDe(req, url), fbp: String(ck._fbp ?? ''), url: origenDe(req) + '/w/' + l.slug })
        }
        const destino = 'https://wa.me/' + numero + '?text=' + encodeURIComponent(mensajeBase + ' ' + MARCA_CODIGO(codigo))
        const pixel = /^\d{5,20}$/.test(l.pixel_id) && !JSON.parse(l.seo || '{}').consentimiento ? l.pixel_id : ''
        const nonce = crypto.randomBytes(16).toString('base64')
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader(
            'Content-Security-Policy',
            `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'${pixel ? ' https://connect.facebook.net' : ''}; img-src 'self' data:${pixel ? ' https://www.facebook.com' : ''}; connect-src ${pixel ? 'https://www.facebook.com https://connect.facebook.net' : "'none'"}; base-uri 'none'; frame-ancestors 'none'`
        )
        res.end(`<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Abriendo WhatsApp…</title>
<style nonce="${nonce}">body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0b0b14;color:#f5f5fa;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:20px}a{display:inline-block;margin-top:16px;background:#3ecf6a;color:#06210f;padding:14px 26px;border-radius:999px;font-weight:700;text-decoration:none}</style>
</head><body><div><p>Abriendo WhatsApp…</p><a id="ir" href="${esc(destino)}">Abrir el chat</a></div>
<script nonce="${nonce}">${pixel ? SCRIPT_PIXEL(pixel, eventoVisita) + "fbq('track','Contact');" : ''}setTimeout(function(){ location.replace(document.getElementById('ir').href); }, ${pixel ? 500 : 50});</script></body></html>`)
    })

    server.post('/p/:slug/registro', (req, res) => {
        if (!mismoOrigen(req)) return json(res, { error: 'Solicitud no permitida' }, 403)
        const l = db.prepare("SELECT * FROM landings WHERE slug = ? AND archivada = 0 AND estado = 'publicada'").get(String(req.params?.slug ?? ''))
        if (!l) return json(res, { error: 'Esta página ya no está disponible.' }, 404)
        const d = cuerpo(req)
        if (d.sitio) return json(res, { ok: true }) // trampa para robots
        if (limiteRegistro(ipDe(req))) return json(res, { error: 'Demasiados envíos. Probá más tarde.' }, 429)
        const nombre = texto(d.nombre, 80)
        const numero = normalizarTelefonoAr(d.telefono)
        if (!nombre) return json(res, { error: 'Escribí tu nombre.' }, 400)
        if (!numero) return json(res, { error: 'Revisá tu número de WhatsApp (con código de área).' }, 400)
        if (!d.consentimiento) return json(res, { error: 'Marcá la casilla para que podamos contactarte.' }, 400)
        const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(d.email ?? '').trim()) ? texto(d.email, 120) : ''
        const bloque = JSON.parse(l.bloques)[Number(d.bloque)]
        const etiquetas = normalizarEtiquetas([l.slug, bloque?.tipo === 'formulario' ? bloque.etiqueta : ''].filter(Boolean))

        sincronizarContactos()
        const existente = obtenerContacto(numero)
        if (existente) {
            actualizarContacto(numero, { optIn: true, etiquetas: [...existente.etiquetas, ...etiquetas], ...(email && !existente.email ? { email } : {}), ...(!existente.nombre ? { nombre } : {}) })
            if (!existente.landingId) db.prepare('UPDATE contactos SET landing_id = ? WHERE numero = ?').run(l.id, numero)
        } else {
            crearContacto({ numero, nombre, email, etiquetas, optIn: true, origen: 'landing', landingId: l.id })
        }
        registrarEvento(null, 'lead_landing', { numero, detalle: { landing: l.nombre, via: 'formulario' } })
        dispararWebhook('lead.nuevo', { numero, nombre, email, landing: l.nombre })
        // Mismo event_id en el navegador (Pixel) y en el servidor (CAPI): Meta los cuenta una sola vez
        const eventId = nuevoEventId()
        const ck = cookies(req)
        db.prepare("INSERT INTO landing_clics (codigo, landing_id, fecha, fbc, fbp, ip, ua, origen_url, numero, usado, tipo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'formulario')").run(
            nuevoCodigo(), l.id, ahora(), String(ck._fbc ?? '').slice(0, 300), String(ck._fbp ?? '').slice(0, 200), ipDe(req), String(req.headers['user-agent'] ?? '').slice(0, 300), (origenDe(req) + '/p/' + l.slug).slice(0, 300), numero, ahora()
        )
        enviarEvento(l, {
            evento: metaDe(l).eventoRegistro,
            eventId,
            numero,
            email,
            nombre,
            clic: { fbc: ck._fbc || '', fbp: ck._fbp || '' },
            ip: ipDe(req),
            ua: String(req.headers['user-agent'] ?? ''),
            url: origenDe(req) + '/p/' + l.slug,
        }).catch(() => {})
        json(res, { ok: true, eventId })
    })
}
