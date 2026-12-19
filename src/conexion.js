import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

/* ================================================================== */
/*  1. ESTADO DE LA CONEXIÓN CON WHATSAPP                              */
/*  iniciando | esperando_qr | conectado | cerrando | desconectado     */
/* ================================================================== */
const actual = { estado: 'iniciando', telefono: '', nombre: '', desde: Date.now(), qrAt: 0, error: '' }

function cambiar(estado, error = '') {
    if (actual.estado !== estado) {
        actual.estado = estado
        actual.desde = Date.now()
    }
    actual.error = error
    if (estado === 'esperando_qr') {
        actual.qrAt = Date.now()
        actual.telefono = ''
        actual.nombre = ''
    }
}

function traducirError(mensajes) {
    const lista = Array.isArray(mensajes) ? mensajes.map(String) : [String(mensajes ?? '')]
    const texto = lista.join(' ')
    if (texto.includes('440') || texto.toLowerCase().includes('replaced')) {
        return 'Hay otra copia del bot usando esta sesión. Cierra la otra ventana de la terminal y toca "Reintentar conexión".'
    }
    if (texto.includes('Maximum reconnection')) {
        return 'No se pudo reconectar después de varios intentos. Revisa tu internet y toca "Reintentar conexión".'
    }
    const codigo = texto.match(/Status code: (\d+)/)?.[1]
    return 'La conexión con WhatsApp falló' + (codigo ? ' (código ' + codigo + ')' : '') + '. Toca "Reintentar conexión"; si sigue igual, reinicia el bot.'
}

/** Estado resumido para el CRM. */
export function estadoWhatsapp() {
    return { estado: actual.estado, telefono: actual.telefono, nombre: actual.nombre }
}

function estadoActual(nombreArchivoQr) {
    let estado = actual.estado
    let error = actual.error
    if (estado === 'cerrando' && Date.now() - actual.desde > 25000) {
        estado = 'desconectado'
        error = 'No se pudo confirmar el cierre de sesión. Toca "Reintentar conexión".'
    }
    let qrDisponible = false
    if (estado === 'esperando_qr') {
        try {
            const st = fs.statSync(path.resolve(nombreArchivoQr))
            qrDisponible = st.mtimeMs >= actual.qrAt - 3000
        } catch {
            qrDisponible = false
        }
    }
    return {
        estado,
        error,
        telefono: actual.telefono,
        nombre: actual.nombre,
        desde: actual.desde,
        qrAt: actual.qrAt,
        qrDisponible,
    }
}

/* ================================================================== */
/*  2. SEGURIDAD (igual que el panel)                                  */
/*  - Sin PANEL_PASSWORD: solo desde esta computadora.                 */
/*  - Con PANEL_PASSWORD: pide esa contraseña.                         */
/*  - Las acciones (POST) exigen una cabecera propia y mismo origen,   */
/*    para que otra página web no pueda cerrar tu sesión.              */
/* ================================================================== */
const hash = (s) => crypto.createHash('sha256').update(String(s)).digest()

function origenSeguro(req) {
    // El servidor del bot acepta peticiones de cualquier sitio (CORS abierto).
    // Acá se rechazan las que vienen de otra página web, para que nadie pueda leer el panel.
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
    if (!process.env.PANEL_PASSWORD) {
        const host = String(req.headers.host ?? '').replace(/:\d+$/, '')
        if (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]') return false
    }
    return true
}

function autorizado(req) {
    if (!origenSeguro(req)) return false
    const clave = process.env.PANEL_PASSWORD // se lee acá porque el .env se carga después de importar
    if (!clave) {
        const ip = req.socket?.remoteAddress ?? ''
        const host = String(req.headers?.host ?? '').replace(/:\d+$/, '')
        const ipLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1'
        const hostLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
        return ipLocal && hostLocal
    }
    const cab = req.headers?.authorization ?? ''
    if (!cab.startsWith('Basic ')) return false
    const partes = Buffer.from(cab.slice(6), 'base64').toString('utf8').split(':')
    partes.shift()
    return crypto.timingSafeEqual(hash(partes.join(':')), hash(clave))
}

function denegar(res) {
    if (process.env.PANEL_PASSWORD) {
        res.statusCode = 401
        res.setHeader('WWW-Authenticate', 'Basic realm="Panel del asistente"')
        res.end('Se necesita contraseña')
    } else {
        res.statusCode = 403
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end('Solo se puede abrir desde la computadora donde corre el bot.')
    }
}

function origenValido(req) {
    if (req.headers['x-panel'] !== '1') return false
    const origen = req.headers.origin
    if (!origen) return true
    try {
        return new URL(origen).host === req.headers.host
    } catch {
        return false
    }
}

/* ================================================================== */
/*  3. CONEXIÓN CON EL PROVEEDOR Y RUTAS                               */
/* ================================================================== */
export function montarConexion(provider) {
    const nombreSesion = provider.globalVendorArgs?.name ?? 'bot'
    const archivoQr = nombreSesion + '.qr.png'
    const carpetaSesion = path.resolve(nombreSesion + '_sessions')

    // Si WhatsApp cierra la sesión (o la cerramos desde el panel), borra la sesión
    // guardada y vuelve a pedir un QR nuevo automáticamente.
    provider.globalVendorArgs.clearAuthOnLogout = true

    provider.on('require_action', () => cambiar('esperando_qr'))
    provider.on('ready', () => cambiar('conectado'))
    provider.on('host', (host) => {
        actual.telefono = String(host?.phone ?? '')
        actual.nombre = String(host?.name ?? '')
    })
    provider.on('auth_failure', (mensajes) => cambiar('desconectado', traducirError(mensajes)))

    async function reconectar() {
        cambiar('iniciando')
        provider.reconnectAttempts = 0
        provider.reconnectInProgress = false
        await provider.delayedReconnect()
    }

    async function cerrarSesion() {
        cambiar('cerrando')
        try {
            await Promise.race([
                provider.vendor.logout(),
                new Promise((_, rechazar) => setTimeout(() => rechazar(new Error('tiempo agotado')), 15000)),
            ])
            // El proveedor detecta el cierre, borra la sesión y genera un QR nuevo solo.
        } catch (e) {
            console.error('No se pudo cerrar la sesión en WhatsApp:', e?.message ?? e)
            // Plan B: borra la sesión guardada y pide un QR nuevo.
            fs.rmSync(carpetaSesion, { recursive: true, force: true })
            await reconectar()
        }
    }

    const enviarJson = (res, datos, codigo = 200) => {
        res.statusCode = codigo
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Cache-Control', 'no-store')
        res.end(JSON.stringify(datos))
    }

    const proteger = (manejador, { accion = false } = {}) => (req, res) => {
        if (!autorizado(req)) return denegar(res)
        if (accion && !origenValido(req)) return enviarJson(res, { error: 'Solicitud no permitida' }, 403)
        Promise.resolve()
            .then(() => manejador(req, res))
            .catch((e) => {
                console.error('Error en la conexión:', e?.message ?? e)
                if (!res.headersSent) enviarJson(res, { error: 'Error interno' }, 500)
            })
    }

    provider.server.get(
        '/panel/conexion',
        proteger((req, res) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.setHeader('Cache-Control', 'no-store')
            res.setHeader('X-Content-Type-Options', 'nosniff')
            res.setHeader(
                'Content-Security-Policy',
                "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'"
            )
            res.end(HTML)
        })
    )

    provider.server.get(
        '/panel/api/conexion',
        proteger((req, res) => enviarJson(res, estadoActual(archivoQr)))
    )

    provider.server.get(
        '/panel/api/qr',
        proteger((req, res) => {
            if (!estadoActual(archivoQr).qrDisponible) {
                res.statusCode = 404
                return res.end()
            }
            const imagen = fs.readFileSync(path.resolve(archivoQr))
            res.setHeader('Content-Type', 'image/png')
            res.setHeader('Cache-Control', 'no-store')
            res.end(imagen)
        })
    )

    provider.server.post(
        '/panel/api/sesion/cerrar',
        proteger(
            async (req, res) => {
                const e = estadoActual(archivoQr).estado
                if (e === 'cerrando') return enviarJson(res, { ok: true })
                enviarJson(res, { ok: true }) // responde ya; el cierre sigue en segundo plano
                await cerrarSesion()
            },
            { accion: true }
        )
    )

    provider.server.post(
        '/panel/api/sesion/reconectar',
        proteger(
            async (req, res) => {
                if (estadoActual(archivoQr).estado !== 'desconectado') {
                    return enviarJson(res, { ok: false, error: 'La conexión no está caída' }, 409)
                }
                enviarJson(res, { ok: true })
                await reconectar()
            },
            { accion: true }
        )
    )

    console.log('🔌 Conexión de WhatsApp: http://localhost:' + (process.env.PORT ?? 3008) + '/panel/conexion')
}

/* ================================================================== */
/*  4. PÁGINA. Nota: no usar comillas invertidas ni signo de dólar     */
/*  con llaves dentro de este bloque.                                  */
/* ================================================================== */
const HTML = String.raw`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Conexión de WhatsApp</title>
<style>
:root{
  --bg:#f3f4f6; --card:#ffffff; --text:#1d2433; --muted:#667085; --line:#e4e7ec;
  --brand:#128c7e; --brand-soft:#e3f6f3; --warn:#b54708; --warn-bg:#fef0c7;
  --ok:#067647; --ok-bg:#dcfae6; --danger:#b42318; --danger-bg:#fee4e2;
}
@media (prefers-color-scheme: dark){
  :root{
    --bg:#0f1417; --card:#182026; --text:#e9edef; --muted:#8696a0; --line:#2a3942;
    --brand:#25d366; --brand-soft:#12332a; --warn:#fdb022; --warn-bg:#3a2a07;
    --ok:#47cd89; --ok-bg:#0d3224; --danger:#f97066; --danger-bg:#3b1512;
  }
}
*{box-sizing:border-box}
html,body{margin:0;height:100%}
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;background:var(--bg);color:var(--text);font-size:14px}
header{display:flex;align-items:center;justify-content:space-between;padding:14px 22px;background:var(--card);border-bottom:1px solid var(--line)}
header h1{font-size:17px;margin:0}
.btn{border:1px solid var(--line);background:var(--card);color:var(--text);border-radius:8px;padding:9px 14px;font-size:13px;cursor:pointer;text-decoration:none}
.btn.primario{background:var(--brand);border-color:var(--brand);color:#fff}
.btn.peligro{background:var(--danger-bg);border-color:var(--danger);color:var(--danger)}
.btn[disabled]{opacity:.5;cursor:default}
main{max-width:640px;margin:0 auto;padding:22px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:22px}
.cab{display:flex;align-items:center;gap:12px}
.punto{width:12px;height:12px;border-radius:50%;background:var(--muted);flex:none}
.punto.ok{background:var(--ok)}
.punto.warn{background:var(--warn)}
.punto.off{background:var(--danger)}
.titulo{font-size:18px;font-weight:700}
.sub{color:var(--muted);margin-top:3px}
.aviso{margin-top:16px;padding:10px 12px;border-radius:8px;background:var(--danger-bg);color:var(--danger);display:none}
.qr{margin-top:18px;display:none;text-align:center}
.qr img{width:280px;height:280px;max-width:100%;background:#fff;padding:10px;border-radius:12px;border:1px solid var(--line)}
.pasos{margin:16px 0 0;padding-left:20px;line-height:1.7;text-align:left;color:var(--text)}
.nota{color:var(--muted);font-size:12px;margin-top:10px}
.acciones{margin-top:20px;display:flex;gap:10px;flex-wrap:wrap}
.datos{margin-top:16px;display:none;border:1px solid var(--line);border-radius:8px}
.datos div{display:flex;justify-content:space-between;padding:9px 12px;border-bottom:1px solid var(--line)}
.datos div:last-child{border-bottom:0}
.datos span:first-child{color:var(--muted)}
</style>
</head>
<body>
<header>
  <h1>Conexión de WhatsApp</h1>
  <a class="btn" href="/crm">← Volver al CRM</a>
</header>
<main>
  <div class="card">
    <div class="cab">
      <span class="punto" id="punto"></span>
      <div>
        <div class="titulo" id="titulo">Comprobando…</div>
        <div class="sub" id="sub"></div>
      </div>
    </div>
    <div class="aviso" id="aviso"></div>
    <div class="datos" id="datos">
      <div><span>Número</span><span id="dNumero"></span></div>
      <div><span>Nombre en WhatsApp</span><span id="dNombre"></span></div>
      <div><span>Sesión iniciada desde</span><span id="dDesde"></span></div>
    </div>
    <div class="qr" id="qr">
      <img id="qrImg" alt="Código QR para vincular WhatsApp">
      <ol class="pasos">
        <li>Abre WhatsApp en el celular del número que va a atender a los clientes.</li>
        <li>Toca los tres puntos (o Configuración) y entra a <b>Dispositivos vinculados</b>.</li>
        <li>Toca <b>Vincular un dispositivo</b> y escanea este código.</li>
      </ol>
      <div class="nota">El código cambia cada pocos segundos; esta pantalla lo actualiza sola.</div>
    </div>
    <div class="acciones">
      <button class="btn peligro" id="bCerrar" style="display:none">Cerrar sesión</button>
      <button class="btn primario" id="bReintentar" style="display:none">Reintentar conexión</button>
    </div>
    <div class="nota" id="notaCerrar" style="display:none">Al cerrar sesión se desvincula este número del bot. Para volver a usarlo vas a tener que escanear un código QR nuevo.</div>
  </div>
</main>
<script>
var ultimoQr = 0;

function $(id) { return document.getElementById(id); }
function mostrar(id, si, tipo) { $(id).style.display = si ? (tipo || 'block') : 'none'; }
function pedir(url, opciones) {
  opciones = opciones || {};
  opciones.cache = 'no-store';
  opciones.headers = Object.assign({ 'X-Panel': '1' }, opciones.headers || {});
  return fetch(url, opciones).then(function (r) {
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  });
}
function hora(ms) {
  return new Date(ms).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function dibujar(c) {
  var punto = $('punto');
  var titulo = $('titulo');
  var sub = $('sub');
  punto.className = 'punto';

  if (c.estado === 'conectado') {
    punto.className = 'punto ok';
    titulo.textContent = 'Sesión iniciada';
    sub.textContent = 'El bot está conectado a WhatsApp y atendiendo mensajes.';
  } else if (c.estado === 'esperando_qr') {
    punto.className = 'punto warn';
    titulo.textContent = 'Falta iniciar sesión';
    sub.textContent = 'Escanea el código QR con WhatsApp para conectar el bot.';
  } else if (c.estado === 'cerrando') {
    punto.className = 'punto warn';
    titulo.textContent = 'Cerrando sesión…';
    sub.textContent = 'Un momento, en unos segundos aparece el código QR para volver a iniciar.';
  } else if (c.estado === 'desconectado') {
    punto.className = 'punto off';
    titulo.textContent = 'Sin conexión con WhatsApp';
    sub.textContent = 'El bot no está recibiendo mensajes.';
  } else {
    punto.className = 'punto warn';
    titulo.textContent = 'Iniciando conexión…';
    sub.textContent = 'Si tarda más de un minuto, reinicia el bot desde la terminal.';
  }

  $('aviso').textContent = c.error || '';
  mostrar('aviso', !!c.error);

  var conectado = c.estado === 'conectado';
  mostrar('datos', conectado);
  if (conectado) {
    $('dNumero').textContent = c.telefono ? '+' + c.telefono : 'sin dato';
    $('dNombre').textContent = c.nombre || 'sin dato';
    $('dDesde').textContent = hora(c.desde);
  }

  var verQr = c.estado === 'esperando_qr' && c.qrDisponible;
  mostrar('qr', verQr);
  if (verQr && c.qrAt !== ultimoQr) {
    ultimoQr = c.qrAt;
    $('qrImg').src = '/panel/api/qr?t=' + c.qrAt;
  }

  mostrar('bCerrar', conectado, 'inline-block');
  mostrar('notaCerrar', conectado);
  mostrar('bReintentar', c.estado === 'desconectado', 'inline-block');
}

function actualizar() {
  pedir('/panel/api/conexion').then(dibujar).catch(function () {
    $('punto').className = 'punto off';
    $('titulo').textContent = 'Sin conexión con el bot';
    $('sub').textContent = 'Comprueba que el bot siga corriendo en la terminal.';
  });
}

$('bCerrar').onclick = function () {
  if (!confirm('¿Cerrar la sesión de WhatsApp? El bot dejará de responder hasta que vuelvas a escanear un código QR.')) return;
  $('bCerrar').disabled = true;
  pedir('/panel/api/sesion/cerrar', { method: 'POST' }).then(function () {
    $('bCerrar').disabled = false;
    actualizar();
  }).catch(function () {
    $('bCerrar').disabled = false;
    alert('No se pudo cerrar la sesión. Inténtalo de nuevo.');
  });
};
$('bReintentar').onclick = function () {
  $('bReintentar').disabled = true;
  pedir('/panel/api/sesion/reconectar', { method: 'POST' }).then(function () {
    $('bReintentar').disabled = false;
    actualizar();
  }).catch(function () {
    $('bReintentar').disabled = false;
    alert('No se pudo reintentar. Reinicia el bot desde la terminal.');
  });
};

actualizar();
setInterval(actualizar, 2000);
</script>
</body>
</html>`