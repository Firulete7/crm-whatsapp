/* CRM · interfaz (sin dependencias). Todo el texto del usuario se inserta con textContent. */
(function () {
  'use strict';

  var S = {
    usuario: null, etapas: [], maxFijadas: 6, claveMinima: 8,
    respuestas: [], noLeidasTotal: 0,
    bandeja: { estado: 'abierta', filtro: 'todos', q: '', numero: null, lista: [], conteos: {}, firma: '', detalle: null },
    contactos: { q: '', etapa: '', etiqueta: '', origen: '', lista: [], etiquetas: [] }
  };
  var NOMBRE_ETAPA = { nuevo: 'Nuevo', contactado: 'Contactado', calificado: 'Calificado', ganado: 'Ganado', perdido: 'Perdido' };
  var NOMBRE_ORIGEN = { whatsapp: 'WhatsApp', manual: 'Manual', importado: 'Importado', landing: 'Landing', api: 'API' };
  var temporizador = null;

  /* ================= Utilidades ================= */
  function el(tag, attrs, hijos) {
    var e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') e.className = v;
        else if (k === 'text') e.textContent = v;
        else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
        else if (k === 'value') e.value = v;
        else if (k === 'checked') e.checked = !!v;
        else if (k === 'style') e.style.cssText = v; // vía CSSOM: la política de seguridad bloquea el atributo style
        else e.setAttribute(k, v === true ? '' : v);
      });
    }
    (hijos || []).forEach(function (h) {
      if (h === null || h === undefined || h === false) return;
      e.appendChild(typeof h === 'string' ? document.createTextNode(h) : h);
    });
    return e;
  }
  function vaciar(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function api(metodo, url, datos) {
    var op = { method: metodo, cache: 'no-store', credentials: 'same-origin', headers: { 'X-CRM': '1' } };
    if (datos !== undefined) { op.headers['Content-Type'] = 'application/json'; op.body = JSON.stringify(datos); }
    return fetch(url, op).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (r.status === 401 && d.sesion === false && S.usuario) { S.usuario = null; iniciar(); }
        if (!r.ok) { var err = new Error(d.error || 'Error ' + r.status); err.datos = d; throw err; }
        return d;
      });
    });
  }
  function aviso(texto, mal) {
    var a = el('div', { class: 'aviso' + (mal ? ' mal' : ''), text: texto });
    document.getElementById('avisos').appendChild(a);
    setTimeout(function () { a.remove(); }, mal ? 6000 : 3000);
  }
  function hora(iso) { return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }); }
  function mismoDia(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }
  function fechaCorta(iso) {
    if (!iso) return '—';
    if (mismoDia(iso, new Date())) return hora(iso);
    var ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
    if (mismoDia(iso, ayer)) return 'Ayer';
    return new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }
  function fechaLarga(iso) { return new Date(iso).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' }); }
  function esTelefono(n) { return /^[0-9]{8,15}$/.test(String(n)); }
  // WhatsApp a veces identifica al cliente con un código interno ("...@lid") en vez del teléfono
  function mostrarNumero(n) { return esTelefono(n) ? '+' + n : 'ID WhatsApp ' + String(n).split('@')[0]; }
  function nombreDe(c) { return c.nombre || mostrarNumero(c.numero); }
  function iniciales(c) {
    var base = (c.nombre || '').trim();
    if (!base) return String(c.numero).split('@')[0].slice(-2);
    var p = base.split(/\s+/);
    return ((p[0] || '')[0] + ((p[1] || '')[0] || '')).toUpperCase();
  }
  function chipEtapa(etapa) { return el('span', { class: 'chip etapa-' + etapa, text: NOMBRE_ETAPA[etapa] || etapa }); }
  function esAdmin() { return S.usuario && S.usuario.rol === 'admin'; }
  function aplicarVariables(texto, c) {
    var nombre = c && c.nombre ? c.nombre.split(/\s+/)[0] : '';
    return texto.replace(/\{nombre\}/g, nombre).replace(/\{telefono\}/g, c ? c.numero : '');
  }
  function selectEtapa(valor, alCambiar, clase) {
    var s = el('select', { class: 'entrada ' + (clase || ''), onchange: function () { alCambiar(s.value); } },
      S.etapas.map(function (e) { return el('option', { value: e, text: NOMBRE_ETAPA[e] }); }));
    s.value = valor;
    return s;
  }

  /* ================= Modal ================= */
  function modal(titulo, cuerpo, botones) {
    var fondo = el('div', { class: 'fondo-modal' });
    function cerrar() { fondo.remove(); document.removeEventListener('keydown', esc); }
    function esc(e) { if (e.key === 'Escape') cerrar(); }
    var pie = el('div', { class: 'mpie' });
    (botones || []).forEach(function (b) {
      pie.appendChild(el('button', { class: 'btn ' + (b.clase || ''), text: b.texto, onclick: function () { b.accion ? b.accion(cerrar) : cerrar(); } }));
    });
    var caja = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, [
      el('div', { class: 'mcab' }, [el('h2', { text: titulo }), el('button', { class: 'btn fantasma chico', text: '✕', 'aria-label': 'Cerrar', onclick: cerrar })]),
      el('div', { class: 'mcuerpo' }, [cuerpo]),
      botones && botones.length ? pie : null
    ]);
    fondo.appendChild(caja);
    fondo.addEventListener('mousedown', function (e) { if (e.target === fondo) cerrar(); });
    document.addEventListener('keydown', esc);
    document.body.appendChild(fondo);
    var primero = caja.querySelector('input, textarea, select');
    if (primero) primero.focus();
    return cerrar;
  }
  function confirmar(titulo, texto, textoBoton, accion) {
    modal(titulo, el('p', { text: texto, style: 'margin:0' }), [
      { texto: 'Cancelar' },
      { texto: textoBoton, clase: 'primario', accion: function (cerrar) { cerrar(); accion(); } }
    ]);
  }
  var idCampo = 0;
  function campo(etiqueta, control, ayuda) {
    var label = el('label', { text: etiqueta });
    var entrada = /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? control : control.querySelector && control.querySelector('input, select, textarea');
    if (entrada) {
      if (!entrada.id) entrada.id = 'campo' + (++idCampo);
      label.setAttribute('for', entrada.id);
    }
    return el('div', { class: 'campo' }, [label, control, ayuda ? el('div', { class: 'ayuda', text: ayuda }) : null]);
  }

  /* ================= Acceso ================= */
  function pantallaAcceso(estado) {
    var raiz = vaciar(document.getElementById('raiz'));
    var configurar = !estado.configurado;
    var err = el('div', { class: 'error' });
    var nombre = el('input', { class: 'entrada', autocomplete: 'name' });
    var email = el('input', { class: 'entrada', type: 'email', autocomplete: 'username' });
    var clave = el('input', { class: 'entrada', type: 'password', autocomplete: configurar ? 'new-password' : 'current-password' });
    var boton = el('button', { class: 'btn primario', type: 'submit', text: configurar ? 'Crear administrador' : 'Ingresar' });
    var form = el('form', { onsubmit: function (e) {
      e.preventDefault();
      err.textContent = '';
      boton.disabled = true;
      var p = configurar
        ? api('POST', '/crm/api/configurar', { nombre: nombre.value, email: email.value, clave: clave.value })
        : api('POST', '/crm/api/ingresar', { email: email.value, clave: clave.value });
      p.then(function () { iniciar(); }).catch(function (e2) { err.textContent = e2.message; boton.disabled = false; });
    } }, [
      configurar ? campo('Tu nombre', nombre) : null,
      campo('Email', email),
      campo('Contraseña', clave, configurar ? 'Mínimo ' + estado.claveMinima + ' caracteres.' : null),
      err, boton
    ]);
    var caja = el('div', { class: 'caja' }, [
      el('div', { class: 'marca', style: 'margin-bottom:18px' }, [el('div', { class: 'logo' }), el('span', { text: 'CRM' })]),
      el('h1', { text: configurar ? 'Configuración inicial' : 'Iniciar sesión' }),
      el('p', { text: configurar ? 'Creá el usuario administrador. Después vas a poder sumar a tu equipo.' : 'Entrá con tu email y contraseña.' })
    ]);
    if (configurar && !estado.puedeConfigurar) {
      caja.appendChild(el('p', { class: 'error', text: 'La configuración inicial se hace desde la computadora donde corre el bot (abrí http://localhost:3008/crm ahí).' }));
    } else caja.appendChild(form);
    raiz.appendChild(el('div', { class: 'acceso' }, [caja]));
    (configurar ? nombre : email).focus();
  }

  /* ================= Estructura ================= */
  var RUTAS = [
    { id: 'dashboard', texto: 'Dashboard' },
    { id: 'bandeja', texto: 'Bandeja' },
    { id: 'contactos', texto: 'Contactos' },
    { id: 'ventas', texto: 'Ventas' },
    { id: 'caja', texto: 'Cierre de caja' },
    { id: 'documentos', texto: 'Documentos' },
    { id: 'info', texto: '+ Info equipo', mas: true },
    { id: 'ranking', texto: 'Ranking', mas: true },
    { id: 'leads', texto: 'Leads', mas: true },
    { id: 'landings', texto: 'Landings', mas: true },
    { id: 'difusiones', texto: 'Difusiones', mas: true },
    { id: 'automatizacion', texto: 'Respuestas y reglas', mas: true },
    { id: 'flujos', texto: 'Flujos', mas: true },
    { id: 'equipo', texto: 'Equipo', mas: true, admin: true },
    { id: 'configuracion', texto: 'Configuración', mas: true, admin: true }
  ];
  var VISTAS = { bandeja: function () { vistaBandeja(); }, contactos: function () { vistaContactos(); }, equipo: function () { vistaEquipo(); } };
  function rutaActual() {
    var id = (location.hash || '#/dashboard').replace(/^#\//, '').split('?')[0];
    if (id === 'respuestas') id = 'automatizacion';
    var r = RUTAS.filter(function (x) { return x.id === id && (!x.admin || esAdmin()); })[0];
    return r ? r.id : 'dashboard';
  }

  function armarApp() {
    var raiz = vaciar(document.getElementById('raiz'));
    var nav = el('nav', { class: 'nav', id: 'nav' });
    var menuMas = el('div', { class: 'menu oculto', id: 'menuMas' });
    RUTAS.forEach(function (r) {
      if (r.admin && !esAdmin()) return;
      var a = el('a', { href: '#/' + r.id, 'data-ruta': r.id }, [r.texto]);
      if (r.id === 'bandeja') a.appendChild(el('span', { class: 'contador oculto', id: 'contadorBandeja' }));
      (r.mas ? menuMas : nav).appendChild(a);
    });
    var botonMas = el('button', { class: 'nav-mas', id: 'botonMas', onclick: function (e) { e.stopPropagation(); menu.classList.add('oculto'); menuMas.classList.toggle('oculto'); } }, ['Más ▾']);
    nav.appendChild(el('div', { class: 'usuario' }, [botonMas, menuMas]));
    var menu = el('div', { class: 'menu oculto' }, [
      el('button', { text: 'Cambiar mi contraseña', onclick: function () { menu.classList.add('oculto'); modalMiClave(); } }),
      esAdmin() ? el('a', { href: '/panel/conexion', target: '_blank', rel: 'noopener', text: 'Conexión de WhatsApp' }) : null,
      el('button', { text: 'Salir', onclick: function () { api('POST', '/crm/api/salir').then(function () { S.usuario = null; iniciar(); }); } })
    ]);
    var botonUsuario = el('button', { class: 'btn fantasma', onclick: function (e) { e.stopPropagation(); menuMas.classList.add('oculto'); menu.classList.toggle('oculto'); } }, [
      S.usuario.nombre, el('span', { class: 'rol', text: S.usuario.rol === 'admin' ? 'Admin' : 'Agente' })
    ]);
    if (!S.clicFuera) {
      S.clicFuera = true;
      document.addEventListener('click', function () { Array.prototype.forEach.call(document.querySelectorAll('.barra .menu'), function (m) { m.classList.add('oculto'); }); });
    }
    raiz.appendChild(el('div', { class: 'app' }, [
      el('header', { class: 'barra' }, [
        el('div', { class: 'marca' }, [el('div', { class: 'logo' }), el('span', { id: 'nombreMarca', text: S.marca || 'CRM' })]),
        nav,
        el('div', { class: 'usuario' }, [botonUsuario, menu])
      ]),
      el('main', { class: 'contenido', id: 'contenido' })
    ]));
  }

  function navegar() {
    var ruta = rutaActual();
    var enMas = false;
    Array.prototype.forEach.call(document.querySelectorAll('#nav a'), function (a) {
      var activo = a.getAttribute('data-ruta') === ruta;
      a.classList.toggle('activo', activo);
      if (activo && a.parentNode.id === 'menuMas') enMas = true;
    });
    var bm = document.getElementById('botonMas');
    if (bm) bm.classList.toggle('activo', enMas);
    var mm = document.getElementById('menuMas');
    if (mm) mm.classList.add('oculto');
    clearInterval(temporizador);
    var cont = document.getElementById('contenido');
    if (cont) cont.scrollTop = 0;
    var vista = VISTAS[ruta] || CRM.vistas[ruta];
    if (vista) vista(vaciar(cont));
    else vaciar(cont).appendChild(el('div', { class: 'vacio', text: 'Esta sección no está disponible.' }));
  }

  function aplicarMarca(a) {
    if (!a) return;
    S.marca = a.nombre || 'CRM';
    var n = document.getElementById('nombreMarca');
    if (n) n.textContent = S.marca;
    var raiz = document.documentElement.style;
    var c = a.colorPrimario || '';
    // El color por defecto lo maneja la hoja de estilos (tiene una versión clara para el modo oscuro)
    if (/^#[0-9a-fA-F]{6}$/.test(c) && c.toLowerCase() !== '#0f766e') {
      var lum = [1, 3, 5].map(function (i) { var v = parseInt(c.substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
      lum = 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2];
      raiz.setProperty('--brand', c);
      raiz.setProperty('--brand-ink', lum > 0.4 ? '#111827' : '#ffffff');
    } else { raiz.removeProperty('--brand'); raiz.removeProperty('--brand-ink'); }
    actualizarContador(S.noLeidasTotal);
  }

  function actualizarContador(n) {
    S.noLeidasTotal = n;
    var c = document.getElementById('contadorBandeja');
    if (c) { c.textContent = String(n); c.classList.toggle('oculto', !n); }
    document.title = (n ? '(' + n + ') ' : '') + (S.marca || 'CRM');
  }

  function cargarRespuestas() {
    return api('GET', '/crm/api/respuestas').then(function (d) { S.respuestas = d.respuestas; });
  }

  /* ================= Bandeja ================= */
  function vistaBandeja() {
    var B = S.bandeja;
    var cont = vaciar(document.getElementById('contenido'));
    var buscar = el('input', { class: 'entrada', type: 'search', placeholder: 'Buscar por nombre o número…', value: B.q });
    buscar.addEventListener('input', function () { B.q = buscar.value; cargarLista(); });
    var pestanas = el('div', { class: 'pestanas', id: 'pestanasEstado' });
    var filtros = el('div', { class: 'filtros', id: 'filtrosBandeja' });
    [['todos', 'Todos'], ['noleidos', 'No leídos'], ['vip', 'VIP']].forEach(function (f) {
      filtros.appendChild(el('button', { class: 'filtro' + (B.filtro === f[0] ? ' activo' : ''), text: f[1], onclick: function () {
        B.filtro = f[0];
        Array.prototype.forEach.call(filtros.children, function (b) { b.classList.remove('activo'); });
        this.classList.add('activo');
        cargarLista();
      } }));
    });
    cont.appendChild(el('div', { class: 'bandeja', id: 'bandeja' }, [
      el('section', { class: 'col-lista' }, [
        el('div', { class: 'cab' }, [pestanas, buscar, filtros]),
        el('div', { class: 'items', id: 'items' }, [el('div', { class: 'vacio', text: 'Cargando…' })])
      ]),
      el('section', { class: 'col-chat', id: 'colChat' }),
      el('aside', { class: 'col-ficha', id: 'colFicha' })
    ]));
    dibujarPestanas();
    var desdeHash = '';
    try { desdeHash = decodeURIComponent(location.hash.split('?n=')[1] || ''); } catch (e) { desdeHash = ''; }
    if (desdeHash) B.numero = desdeHash;
    pintarChatVacio();
    cargarRespuestas().catch(function () {});
    cargarLista();
    if (B.numero) abrirConversacion(B.numero);
    temporizador = setInterval(function () {
      if (document.hidden) return;
      cargarLista();
      if (B.numero) cargarConversacion(false);
    }, 4000);
  }

  function dibujarPestanas() {
    var B = S.bandeja;
    var p = document.getElementById('pestanasEstado');
    if (!p) return;
    vaciar(p);
    [['abierta', 'Abiertas'], ['pendiente', 'Pendientes'], ['cerrada', 'Cerradas'], ['todas', 'Todas']].forEach(function (x) {
      var n = B.conteos[x[0]];
      p.appendChild(el('button', { class: 'pestana' + (B.estado === x[0] ? ' activa' : ''), onclick: function () {
        B.estado = x[0]; dibujarPestanas(); cargarLista();
      } }, [x[1], n !== undefined ? el('span', { class: 'n', text: String(n) }) : null]));
    });
  }

  function cargarLista() {
    var B = S.bandeja;
    var url = '/crm/api/conversaciones?estado=' + encodeURIComponent(B.estado) + '&filtro=' + encodeURIComponent(B.filtro) + '&q=' + encodeURIComponent(B.q);
    return api('GET', url).then(function (d) {
      B.lista = d.conversaciones;
      B.conteos = d.conteos;
      actualizarContador(d.noLeidasTotal);
      dibujarPestanas();
      dibujarLista();
    }).catch(function () {});
  }

  function dibujarLista() {
    var B = S.bandeja;
    var cont = document.getElementById('items');
    if (!cont) return;
    vaciar(cont);
    if (!B.lista.length) {
      var hay = B.conteos.todas > 0;
      cont.appendChild(el('div', { class: 'vacio', text: hay ? 'No hay conversaciones con este filtro.' : 'Todavía no hay conversaciones. Cuando alguien le escriba a tu WhatsApp, aparece acá.' }));
      return;
    }
    B.lista.forEach(function (c) {
      var prefijo = c.ultimoRol === 'bot' ? 'Bot: ' : (c.ultimoRol === 'humano' ? 'Equipo: ' : '');
      var marcas = el('div', { class: 'marcas' }, [chipEtapa(c.etapa)].concat(c.etiquetas.slice(0, 3).map(function (t) { return el('span', { class: 'chip', text: t }); })));
      if (c.botPausado) marcas.appendChild(el('span', { class: 'chip', text: 'Bot en pausa' }));
      cont.appendChild(el('div', { class: 'item' + (c.numero === B.numero ? ' sel' : '') + (c.noLeidos ? ' no-leido' : ''), onclick: function () { abrirConversacion(c.numero); } }, [
        el('div', { class: 'avatar', text: iniciales(c) }),
        el('div', { class: 'cuerpo' }, [
          el('div', { class: 'fila' }, [
            el('div', { class: 'nombre' }, [c.vip ? el('span', { class: 'vip', text: '★ ' }) : null, nombreDe(c)]),
            el('div', { class: 'hora', text: fechaCorta(c.ultimoContacto) })
          ]),
          el('div', { class: 'fila' }, [
            el('div', { class: 'prev', text: prefijo + c.ultimoTexto }),
            c.noLeidos ? el('span', { class: 'burbuja', text: String(c.noLeidos) }) : null
          ]),
          marcas
        ])
      ]));
    });
  }

  function pintarChatVacio() {
    var chat = document.getElementById('colChat');
    if (!chat) return;
    vaciar(chat).appendChild(el('div', { class: 'vacio', style: 'margin:auto', text: 'Elegí una conversación para empezar.' }));
    vaciar(document.getElementById('colFicha'));
    document.getElementById('bandeja').classList.add('sin-ficha');
  }

  function abrirConversacion(numero) {
    var B = S.bandeja;
    B.numero = numero;
    B.firma = '';
    B.detalle = null;
    history.replaceState(null, '', '#/bandeja?n=' + encodeURIComponent(numero));
    document.getElementById('bandeja').classList.add('con-chat');
    dibujarLista();
    cargarConversacion(true);
  }

  function cargarConversacion(forzar) {
    var B = S.bandeja;
    var numero = B.numero;
    return api('GET', '/crm/api/conversacion?n=' + encodeURIComponent(numero)).then(function (c) {
      if (B.numero !== numero) return;
      var ultimo = c.mensajes.length ? c.mensajes[c.mensajes.length - 1].fecha : '';
      var firma = [c.numero, c.estado, c.mensajes.length, ultimo, c.nombre, c.botPausado, JSON.stringify(c.contacto)].join('|');
      if (!forzar && firma === B.firma) return;
      var primeraVez = !B.detalle;
      B.firma = firma;
      B.detalle = c;
      if (primeraVez) dibujarFicha(c);
      dibujarChat(c, primeraVez || forzar);
      var hayNoLeidos = c.mensajes.some(function (m) { return m.rol === 'cliente' && m.fecha > (c.leidoHasta || ''); });
      if (hayNoLeidos && !document.hidden) {
        api('POST', '/crm/api/conversacion/leida?n=' + encodeURIComponent(numero)).then(cargarLista).catch(function () {});
      }
    }).catch(function (e) {
      if (B.numero !== numero) return;
      B.numero = null;
      history.replaceState(null, '', '#/bandeja');
      pintarChatVacio();
      if (forzar) aviso(e.message, true);
    });
  }

  function dibujarChat(c, bajar) {
    var chat = document.getElementById('colChat');
    if (!chat) return;
    var previo = chat.querySelector('.msgs');
    var cerca = previo ? previo.scrollHeight - previo.scrollTop - previo.clientHeight < 80 : true;
    var compositor = document.getElementById('compositor');
    if (compositor && compositor.getAttribute('data-n') !== c.numero) compositor = null;
    var foco = compositor && compositor.contains(document.activeElement);
    if (compositor) compositor.remove();
    vaciar(chat);

    var seg = el('div', { class: 'segmentado' });
    [['abierta', 'Abierta'], ['pendiente', 'Pendiente'], ['cerrada', 'Cerrada']].forEach(function (x) {
      seg.appendChild(el('button', { class: c.estado === x[0] ? 'activo' : '', text: x[1], onclick: function () {
        if (c.estado === x[0]) return;
        api('POST', '/crm/api/conversacion/estado?n=' + encodeURIComponent(c.numero), { estado: x[0] })
          .then(function () { aviso('Conversación marcada como ' + x[1].toLowerCase()); cargarConversacion(true); cargarLista(); })
          .catch(function (e) { aviso(e.message, true); });
      } }));
    });
    var sub = mostrarNumero(c.numero) + (c.estado === 'pendiente' && c.motivo ? ' · ' + c.motivo : '');
    var subEl = el('div', { class: 's', text: sub, title: c.motivo || '' });
    chat.appendChild(el('div', { class: 'chat-cab' }, [
      el('div', { class: 'grupo' }, [
        el('button', { class: 'btn chico fantasma', text: '←', 'aria-label': 'Volver', onclick: function () {
          S.bandeja.numero = null; history.replaceState(null, '', '#/bandeja');
          document.getElementById('bandeja').classList.remove('con-chat'); pintarChatVacio(); dibujarLista();
        } }),
        el('div', {}, [el('div', { class: 't', text: nombreDe(c) }), subEl])
      ]),
      el('div', { class: 'grupo' }, [
        seg,
        esTelefono(c.numero) ? el('a', { class: 'btn chico', href: 'https://wa.me/' + c.numero, target: '_blank', rel: 'noopener noreferrer', text: 'Abrir en WhatsApp' }) : null
      ])
    ]));

    var area = el('div', { class: 'msgs' });
    var dia = null;
    var marcaNuevos = false;
    c.mensajes.forEach(function (m) {
      if (!dia || !mismoDia(dia, m.fecha)) { area.appendChild(el('div', { class: 'separador', text: fechaLarga(m.fecha) })); dia = m.fecha; }
      if (!marcaNuevos && c.leidoHasta && m.rol === 'cliente' && m.fecha > c.leidoHasta) {
        area.appendChild(el('div', { class: 'nuevos', text: 'Mensajes nuevos' }));
        marcaNuevos = true;
      }
      var quien = m.rol === 'bot' ? 'Bot' : (m.rol === 'humano' ? (m.autor || 'Equipo') : null);
      area.appendChild(el('div', { class: 'm ' + m.rol }, [
        quien ? el('span', { class: 'quien', text: quien }) : null,
        m.texto,
        m.rol !== 'sistema' ? el('span', { class: 'h', text: hora(m.fecha) }) : el('span', { class: 'h', text: hora(m.fecha), style: 'text-align:center' })
      ]));
    });
    chat.appendChild(area);
    chat.appendChild(compositor || crearCompositor(c));
    actualizarEstadoBot(c);
    if (foco) document.getElementById('texto').focus();
    if (bajar || cerca) area.scrollTop = area.scrollHeight;
  }

  function crearCompositor(c) {
    var cont = el('div', { class: 'compositor', id: 'compositor', 'data-n': c.numero });
    var estadoBot = el('div', { class: 'estado-bot', id: 'estadoBot' });
    var fijadas = el('div', { class: 'fijadas', id: 'fijadas' });
    var ta = el('textarea', { class: 'entrada', id: 'texto', rows: '2', maxlength: '1500', placeholder: 'Escribí tu respuesta… (escribí / para usar una respuesta rápida)' });
    var selector = el('div', { class: 'selector oculto' });
    var indice = 0;
    var opciones = [];

    function insertar(r) {
      ta.value = aplicarVariables(r.texto, S.bandeja.detalle || c);
      selector.classList.add('oculto');
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      ajustar();
    }
    function mostrarSelector(filtro) {
      var f = filtro.toLowerCase();
      opciones = S.respuestas.filter(function (r) { return !f || r.titulo.toLowerCase().indexOf(f) !== -1 || r.texto.toLowerCase().indexOf(f) !== -1; });
      vaciar(selector);
      if (!S.respuestas.length) {
        selector.appendChild(el('div', { class: 'op' }, [el('span', { text: 'Todavía no hay respuestas rápidas. Se crean en la sección Respuestas rápidas.' })]));
      } else if (!opciones.length) {
        selector.appendChild(el('div', { class: 'op' }, [el('span', { text: 'Ninguna respuesta coincide.' })]));
      }
      indice = Math.min(indice, Math.max(0, opciones.length - 1));
      opciones.forEach(function (r, i) {
        selector.appendChild(el('div', { class: 'op' + (i === indice ? ' sel' : ''), onmousedown: function (e) { e.preventDefault(); insertar(r); } }, [
          el('b', { text: r.titulo }), el('span', { text: r.texto })
        ]));
      });
      selector.classList.remove('oculto');
    }
    function ajustar() { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; }
    ta.addEventListener('input', function () {
      ajustar();
      if (ta.value.charAt(0) === '/') { indice = 0; mostrarSelector(ta.value.slice(1)); } else selector.classList.add('oculto');
    });
    ta.addEventListener('blur', function () { setTimeout(function () { selector.classList.add('oculto'); }, 150); });
    ta.addEventListener('keydown', function (e) {
      var abierto = !selector.classList.contains('oculto') && opciones.length;
      if (abierto && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        indice = (indice + (e.key === 'ArrowDown' ? 1 : -1) + opciones.length) % opciones.length;
        mostrarSelector(ta.value.slice(1));
        return;
      }
      if (abierto && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); insertar(opciones[indice]); return; }
      if (e.key === 'Escape') { selector.classList.add('oculto'); return; }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); }
    });
    var boton = el('button', { class: 'btn primario', id: 'bEnviar', text: 'Enviar', onclick: function () { enviar(); } });
    var botonRapidas = el('button', { class: 'btn', title: 'Respuestas rápidas', text: '⚡', onclick: function () {
      if (selector.classList.contains('oculto')) { indice = 0; mostrarSelector(''); ta.focus(); } else selector.classList.add('oculto');
    } });

    function enviar() {
      var t = ta.value.trim();
      var numero = S.bandeja.numero;
      if (!t || !numero) return;
      boton.disabled = true;
      api('POST', '/crm/api/conversacion/enviar?n=' + encodeURIComponent(numero), { texto: t }).then(function () {
        ta.value = ''; ajustar(); boton.disabled = false;
        cargarConversacion(true); cargarLista();
      }).catch(function (e) { boton.disabled = false; aviso(e.message, true); });
    }

    S.respuestas.filter(function (r) { return r.fijada; }).forEach(function (r) {
      fijadas.appendChild(el('button', { text: r.titulo, title: r.texto, onclick: function () { insertar(r); } }));
    });
    cont.appendChild(selector);
    cont.appendChild(estadoBot);
    if (fijadas.children.length) cont.appendChild(fijadas);
    cont.appendChild(el('div', { class: 'fila-envio' }, [botonRapidas, ta, boton]));
    cont.appendChild(el('div', { class: 'ayuda', style: 'margin-top:6px', text: 'Enter envía · Shift + Enter hace un salto de línea · Al responder, el bot se pausa con este cliente.' }));
    return cont;
  }

  function actualizarEstadoBot(c) {
    var barra = document.getElementById('estadoBot');
    if (!barra) return;
    vaciar(barra);
    barra.className = 'estado-bot' + (c.botPausado ? ' pausa' : '');
    var texto = c.botPausado ? 'Bot pausado con este cliente hasta las ' + hora(c.pausaHasta) + '.' : 'El bot responde solo a este cliente.';
    var accion = c.botPausado ? 'reactivar' : 'pausar';
    barra.appendChild(el('span', { text: texto }));
    barra.appendChild(el('button', { class: 'enlace', text: c.botPausado ? 'Reactivar bot' : 'Pausar bot', onclick: function () {
      api('POST', '/crm/api/conversacion/bot?n=' + encodeURIComponent(c.numero), { accion: accion })
        .then(function () { cargarConversacion(true); cargarLista(); })
        .catch(function (e) { aviso(e.message, true); });
    } }));
  }

  /* ----- Ficha del contacto (columna derecha) ----- */
  function guardarContacto(numero, cambios, mensaje) {
    return api('POST', '/crm/api/contacto?n=' + encodeURIComponent(numero), cambios).then(function (d) {
      if (mensaje) aviso(mensaje);
      return d.contacto;
    }).catch(function (e) { aviso(e.message, true); throw e; });
  }

  function editorEtiquetas(inicial, alCambiar) {
    var etiquetas = inicial.slice();
    var caja = el('div', { class: 'editor-etiquetas' });
    var input = el('input', { placeholder: 'Agregar etiqueta…', maxlength: '30' });
    function dibujar() {
      vaciar(caja);
      etiquetas.forEach(function (t, i) {
        caja.appendChild(el('span', { class: 'chip' }, [t, el('button', { 'aria-label': 'Quitar ' + t, text: '×', onclick: function () {
          etiquetas.splice(i, 1); dibujar(); alCambiar(etiquetas.slice());
        } })]));
      });
      caja.appendChild(input);
    }
    function agregar() {
      var v = input.value.trim().toLowerCase().replace(/,/g, '');
      input.value = '';
      if (!v || etiquetas.indexOf(v) !== -1) return;
      etiquetas.push(v); dibujar(); input.focus(); alCambiar(etiquetas.slice());
    }
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); agregar(); }
      if (e.key === 'Backspace' && !input.value && etiquetas.length) { etiquetas.pop(); dibujar(); input.focus(); alCambiar(etiquetas.slice()); }
    });
    input.addEventListener('blur', function () { if (input.value.trim()) agregar(); });
    dibujar();
    caja.obtener = function () { return etiquetas.slice(); };
    return caja;
  }

  function dibujarFicha(c) {
    var ficha = document.getElementById('colFicha');
    if (!ficha) return;
    document.getElementById('bandeja').classList.remove('sin-ficha');
    vaciar(ficha);
    var k = c.contacto || { nombre: '', etapa: 'nuevo', etiquetas: [], vip: false, notas: '' };
    var nombre = el('input', { class: 'entrada', value: k.nombre || c.nombreWhatsapp, maxlength: '80' });
    nombre.addEventListener('change', function () {
      guardarContacto(c.numero, { nombre: nombre.value }, 'Nombre guardado').then(function () { cargarConversacion(true); cargarLista(); });
    });
    var notas = el('textarea', { class: 'entrada', rows: '5', maxlength: '2000', value: k.notas, placeholder: 'Notas internas sobre este cliente…' });
    notas.addEventListener('change', function () { guardarContacto(c.numero, { notas: notas.value }, 'Notas guardadas'); });
    var vip = el('input', { type: 'checkbox', checked: k.vip });
    vip.addEventListener('change', function () { guardarContacto(c.numero, { vip: vip.checked }).then(cargarLista); });

    ficha.appendChild(el('h3', { text: 'Contacto' }));
    ficha.appendChild(campo('Nombre', nombre, c.nombreWhatsapp && c.nombreWhatsapp !== k.nombre ? 'En WhatsApp: ' + c.nombreWhatsapp : null));
    ficha.appendChild(campo('Teléfono', el('div', { text: mostrarNumero(c.numero) }), esTelefono(c.numero) ? null : 'WhatsApp no compartió el teléfono de este cliente; igual podés responderle desde acá.'));
    ficha.appendChild(campo('Etapa', selectEtapa(k.etapa, function (v) {
      guardarContacto(c.numero, { etapa: v }, 'Etapa: ' + NOMBRE_ETAPA[v]).then(cargarLista);
    })));
    ficha.appendChild(campo('Etiquetas', editorEtiquetas(k.etiquetas, function (lista) {
      guardarContacto(c.numero, { etiquetas: lista }).then(cargarLista);
    }), 'Enter para agregar.'));
    ficha.appendChild(el('div', { class: 'campo' }, [el('label', { class: 'casilla' }, [vip, el('span', { text: '★ Cliente VIP' })])]));
    ficha.appendChild(campo('Notas', notas, 'Se guardan al salir del campo.'));
    ficha.appendChild(campo('Primer contacto', el('div', { text: new Date(c.primerContacto).toLocaleString('es-AR') })));
  }

  /* ================= Contactos ================= */
  function vistaContactos() {
    var C = S.contactos;
    var cont = vaciar(document.getElementById('contenido'));
    var pagina = el('div', { class: 'pagina' });
    pagina.appendChild(el('div', { class: 'pagina-cab' }, [
      el('div', {}, [el('h1', { text: 'Contactos' }), el('p', { text: 'Tu base de clientes con etapas de venta, etiquetas y notas.' })]),
      el('div', { class: 'grupo' }, [
        esAdmin() ? el('button', { class: 'btn', text: 'Importar CSV', onclick: modalImportar }) : null,
        esAdmin() ? el('button', { class: 'btn', text: 'Exportar CSV', onclick: exportar }) : null,
        el('button', { class: 'btn primario', text: '+ Nuevo contacto', onclick: function () { modalContacto(null); } })
      ])
    ]));
    pagina.appendChild(el('div', { class: 'resumen-etapas', id: 'resumenEtapas' }));

    var buscar = el('input', { class: 'entrada buscar', type: 'search', placeholder: 'Buscar por nombre o teléfono…', value: C.q });
    var espera = null;
    buscar.addEventListener('input', function () { clearTimeout(espera); espera = setTimeout(function () { C.q = buscar.value; cargarContactos(); }, 250); });
    var etiqueta = el('select', { class: 'entrada', id: 'filtroEtiqueta', onchange: function () { C.etiqueta = etiqueta.value; cargarContactos(); } });
    var origen = el('select', { class: 'entrada', onchange: function () { C.origen = origen.value; cargarContactos(); } },
      [el('option', { value: '', text: 'Todos los orígenes' })].concat(Object.keys(NOMBRE_ORIGEN).map(function (o) { return el('option', { value: o, text: NOMBRE_ORIGEN[o] }); })));
    origen.value = C.origen;
    pagina.appendChild(el('div', { class: 'tarjeta' }, [
      el('div', { class: 'barra-filtros' }, [buscar, etiqueta, origen]),
      el('div', { id: 'tablaContactos' }, [el('div', { class: 'vacio', text: 'Cargando…' })])
    ]));
    cont.appendChild(pagina);
    cargarContactos();
    temporizador = setInterval(function () { if (!document.hidden && !document.querySelector('.fondo-modal')) cargarContactos(true); }, 15000);
  }

  function cargarContactos(silencioso) {
    var C = S.contactos;
    var url = '/crm/api/contactos?q=' + encodeURIComponent(C.q) + '&etiqueta=' + encodeURIComponent(C.etiqueta) + '&origen=' + encodeURIComponent(C.origen);
    return api('GET', url).then(function (d) {
      C.lista = d.contactos;
      C.etiquetas = d.etiquetas;
      dibujarResumenEtapas();
      dibujarFiltroEtiquetas();
      if (silencioso && document.activeElement && document.activeElement.closest && document.activeElement.closest('#tablaContactos')) return;
      dibujarTablaContactos();
    }).catch(function (e) { if (!silencioso) aviso(e.message, true); });
  }

  function dibujarResumenEtapas() {
    var C = S.contactos;
    var cont = document.getElementById('resumenEtapas');
    if (!cont) return;
    vaciar(cont);
    S.etapas.forEach(function (e) {
      var n = C.lista.filter(function (c) { return c.etapa === e; }).length;
      cont.appendChild(el('button', { class: C.etapa === e ? 'activo' : '', title: 'Filtrar por ' + NOMBRE_ETAPA[e], onclick: function () {
        C.etapa = C.etapa === e ? '' : e; dibujarResumenEtapas(); dibujarTablaContactos();
      } }, [chipEtapa(e), el('div', { class: 'n', text: String(n) })]));
    });
  }

  function dibujarFiltroEtiquetas() {
    var C = S.contactos;
    var s = document.getElementById('filtroEtiqueta');
    if (!s) return;
    vaciar(s);
    s.appendChild(el('option', { value: '', text: 'Todas las etiquetas' }));
    C.etiquetas.forEach(function (t) { s.appendChild(el('option', { value: t.nombre, text: t.nombre + ' (' + t.cantidad + ')' })); });
    if (C.etiqueta && !C.etiquetas.some(function (t) { return t.nombre === C.etiqueta; })) s.appendChild(el('option', { value: C.etiqueta, text: C.etiqueta }));
    s.value = C.etiqueta;
  }

  function dibujarTablaContactos() {
    var C = S.contactos;
    var cont = document.getElementById('tablaContactos');
    if (!cont) return;
    vaciar(cont);
    var lista = C.lista.filter(function (c) { return !C.etapa || c.etapa === C.etapa; });
    if (!lista.length) {
      cont.appendChild(el('div', { class: 'vacio', text: C.lista.length ? 'Ningún contacto coincide con el filtro.' : 'Todavía no hay contactos. Se suman solos cuando te escriben por WhatsApp, o podés crearlos o importarlos.' }));
      return;
    }
    var cuerpo = el('tbody');
    lista.forEach(function (c) {
      var estrella = el('button', { class: 'estrella' + (c.vip ? ' on' : ''), title: c.vip ? 'Quitar VIP' : 'Marcar como VIP', text: '★', onclick: function () {
        guardarContacto(c.numero, { vip: !c.vip }).then(function () { cargarContactos(); });
      } });
      cuerpo.appendChild(el('tr', {}, [
        el('td', { style: 'width:32px' }, [estrella]),
        el('td', {}, [el('div', { text: c.nombre || 'Sin nombre', style: 'font-weight:600' }), el('div', { class: 'sub', text: mostrarNumero(c.numero) })]),
        el('td', { class: 'ocultar-movil' }, [el('div', { class: 'grupo' }, c.etiquetas.map(function (t) { return el('span', { class: 'chip', text: t }); }))]),
        el('td', {}, [selectEtapa(c.etapa, function (v) {
          guardarContacto(c.numero, { etapa: v }, 'Etapa: ' + NOMBRE_ETAPA[v]).then(function () { cargarContactos(); });
        })]),
        el('td', { class: 'ocultar-movil sub', text: NOMBRE_ORIGEN[c.origen] || c.origen }),
        el('td', { class: 'ocultar-movil sub', text: c.ultimoContacto ? fechaCorta(c.ultimoContacto) : '—' }),
        el('td', {}, [el('div', { class: 'acciones' }, [
          c.tieneConversacion
            ? el('a', { class: 'btn chico', href: '#/bandeja?n=' + encodeURIComponent(c.numero), text: 'Abrir chat' })
            : el('button', { class: 'btn chico', text: 'Enviar mensaje', onclick: function () { modalPrimerMensaje(c); } }),
          el('button', { class: 'btn chico', text: 'Editar', onclick: function () { modalContacto(c); } }),
          esAdmin() ? el('button', { class: 'btn chico peligro', text: 'Eliminar', onclick: function () {
            confirmar('Eliminar contacto', 'Se va a eliminar a ' + nombreDe(c) + ' y todo su historial de mensajes. No se puede deshacer.', 'Eliminar', function () {
              api('POST', '/crm/api/contacto/eliminar?n=' + encodeURIComponent(c.numero)).then(function () { aviso('Contacto eliminado'); cargarContactos(); }).catch(function (e) { aviso(e.message, true); });
            });
          } }) : null
        ])])
      ]));
    });
    cont.appendChild(el('table', { class: 'tabla' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', {}), el('th', { text: 'Contacto' }), el('th', { class: 'ocultar-movil', text: 'Etiquetas' }), el('th', { text: 'Etapa' }),
        el('th', { class: 'ocultar-movil', text: 'Origen' }), el('th', { class: 'ocultar-movil', text: 'Último mensaje' }), el('th', {})
      ])]),
      cuerpo
    ]));
    cont.appendChild(el('div', { class: 'pie-tabla', text: lista.length + ' contacto' + (lista.length === 1 ? '' : 's') }));
  }

  function modalContacto(c) {
    var nuevo = !c;
    var k = c || { nombre: '', numero: '', etapa: 'nuevo', etiquetas: [], vip: false, notas: '' };
    var err = el('div', { class: 'error' });
    var nombre = el('input', { class: 'entrada', value: k.nombre, maxlength: '80' });
    var numero = el('input', { class: 'entrada', value: k.numero, inputmode: 'tel', placeholder: '5491122334455', disabled: !nuevo });
    var etapa = selectEtapa(k.etapa, function () {});
    var etiquetas = editorEtiquetas(k.etiquetas, function () {});
    var vip = el('input', { type: 'checkbox', checked: k.vip });
    var notas = el('textarea', { class: 'entrada', rows: '4', maxlength: '2000', value: k.notas });
    modal(nuevo ? 'Nuevo contacto' : 'Editar contacto', el('div', {}, [
      campo('Nombre', nombre),
      campo('Teléfono', numero, nuevo ? 'Con código de país y sin el 15. Ej. Argentina: 549 + característica + número.' : 'El teléfono no se puede cambiar.'),
      campo('Etapa', etapa),
      campo('Etiquetas', etiquetas, 'Enter para agregar.'),
      el('div', { class: 'campo' }, [el('label', { class: 'casilla' }, [vip, el('span', { text: '★ Cliente VIP' })])]),
      campo('Notas', notas),
      err
    ]), [
      { texto: 'Cancelar' },
      { texto: nuevo ? 'Crear contacto' : 'Guardar', clase: 'primario', accion: function (cerrar) {
        var datos = { nombre: nombre.value, etapa: etapa.value, etiquetas: etiquetas.obtener(), vip: vip.checked, notas: notas.value };
        var p = nuevo
          ? api('POST', '/crm/api/contactos', Object.assign({ numero: numero.value }, datos))
          : api('POST', '/crm/api/contacto?n=' + encodeURIComponent(k.numero), datos);
        p.then(function () { cerrar(); aviso(nuevo ? 'Contacto creado' : 'Contacto guardado'); cargarContactos(); })
          .catch(function (e) { err.textContent = e.message; });
      } }
    ]);
  }

  function modalPrimerMensaje(c) {
    var err = el('div', { class: 'error' });
    var ta = el('textarea', { class: 'entrada', rows: '4', maxlength: '1500', placeholder: 'Hola ' + (c.nombre ? c.nombre.split(/\s+/)[0] : '') + '…' });
    modal('Enviar mensaje a ' + nombreDe(c), el('div', {}, [
      campo('Mensaje', ta, 'Se envía por el WhatsApp conectado al bot. Escribile solo a personas que te dieron su número.'),
      err
    ]), [
      { texto: 'Cancelar' },
      { texto: 'Enviar', clase: 'primario', accion: function (cerrar) {
        if (!ta.value.trim()) { err.textContent = 'Escribí un mensaje.'; return; }
        api('POST', '/crm/api/conversacion/enviar?n=' + encodeURIComponent(c.numero), { texto: ta.value })
          .then(function () { cerrar(); aviso('Mensaje enviado'); location.hash = '#/bandeja?n=' + encodeURIComponent(c.numero); })
          .catch(function (e) { err.textContent = e.message; });
      } }
    ]);
  }

  function exportar() {
    var C = S.contactos;
    location.href = '/crm/api/contactos.csv?q=' + encodeURIComponent(C.q) + '&etapa=' + encodeURIComponent(C.etapa) + '&etiqueta=' + encodeURIComponent(C.etiqueta) + '&origen=' + encodeURIComponent(C.origen);
  }

  function modalImportar() {
    var err = el('div', { class: 'error' });
    var resultado = el('div', { class: 'ayuda' });
    var archivo = el('input', { type: 'file', accept: '.csv,text/csv', class: 'entrada' });
    modal('Importar contactos', el('div', {}, [
      el('p', { style: 'margin-top:0', text: 'Subí un archivo CSV (se puede exportar desde Excel o Google Sheets). La primera fila tiene que tener los nombres de las columnas:' }),
      el('p', { class: 'ayuda', text: 'telefono (obligatoria), nombre, etapa, etiquetas, notas. Las etiquetas van separadas por coma. Si el teléfono ya existe, se actualiza.' }),
      campo('Archivo', archivo),
      resultado, err
    ]), [
      { texto: 'Cerrar' },
      { texto: 'Importar', clase: 'primario', accion: function () {
        err.textContent = ''; resultado.textContent = '';
        var f = archivo.files[0];
        if (!f) { err.textContent = 'Elegí un archivo.'; return; }
        if (f.size > 90 * 1024) { err.textContent = 'El archivo es muy grande (máximo 90 KB, unos 2000 contactos). Dividilo en partes.'; return; }
        var lector = new FileReader();
        lector.onload = function () {
          api('POST', '/crm/api/contactos/importar', { csv: lector.result }).then(function (d) {
            resultado.textContent = 'Listo: ' + d.creados + ' creados, ' + d.actualizados + ' actualizados.' + (d.errores.length ? ' Filas con problemas: ' + d.errores.join(' · ') : '');
            cargarContactos();
          }).catch(function (e) { err.textContent = e.message; });
        };
        lector.readAsText(f);
      } }
    ]);
  }

  /* ================= Respuestas rápidas ================= */
  function vistaRespuestas(destino) {
    var cont = destino ? vaciar(destino) : vaciar(document.getElementById('contenido'));
    var pagina = el('div', { class: 'pagina' });
    pagina.appendChild(el('div', { class: 'pagina-cab' }, [
      el('div', {}, [
        el('h1', { text: 'Respuestas rápidas' }),
        el('p', { text: 'Textos listos para usar en la bandeja. Variables: {nombre} y {telefono}. En el chat, escribí / para buscarlas.' })
      ]),
      esAdmin() ? el('button', { class: 'btn primario', text: '+ Nueva respuesta', onclick: function () { modalRespuesta(null); } }) : null
    ]));
    pagina.appendChild(el('div', { class: 'lista-respuestas', id: 'listaRespuestas' }));
    cont.appendChild(pagina);
    cargarRespuestas().then(dibujarRespuestas).catch(function (e) { aviso(e.message, true); });
  }

  function dibujarRespuestas() {
    var cont = document.getElementById('listaRespuestas');
    if (!cont) return;
    vaciar(cont);
    if (!S.respuestas.length) {
      cont.appendChild(el('div', { class: 'tarjeta vacio', text: esAdmin() ? 'Todavía no hay respuestas. Creá la primera con el botón de arriba.' : 'Todavía no hay respuestas. Las crea un administrador.' }));
      return;
    }
    S.respuestas.forEach(function (r) {
      cont.appendChild(el('div', { class: 'tarjeta respuesta' }, [
        el('div', { class: 'txt' }, [
          el('b', {}, [r.titulo, r.fijada ? el('span', { class: 'chip etapa-ganado', text: 'Fijada en la bandeja' }) : null]),
          el('p', { text: r.texto })
        ]),
        esAdmin() ? el('div', { class: 'acciones' }, [
          el('button', { class: 'btn chico', text: 'Editar', onclick: function () { modalRespuesta(r); } }),
          el('button', { class: 'btn chico peligro', text: 'Eliminar', onclick: function () {
            confirmar('Eliminar respuesta', '¿Eliminar "' + r.titulo + '"?', 'Eliminar', function () {
              api('POST', '/crm/api/respuestas/eliminar?id=' + r.id).then(function (d) { S.respuestas = d.respuestas; dibujarRespuestas(); aviso('Respuesta eliminada'); })
                .catch(function (e) { aviso(e.message, true); });
            });
          } })
        ]) : null
      ]));
    });
  }

  function modalRespuesta(r) {
    var x = r || { titulo: '', texto: '', fijada: false };
    var err = el('div', { class: 'error' });
    var titulo = el('input', { class: 'entrada', value: x.titulo, maxlength: '60', placeholder: 'Ej: Saludo, Horarios, Medios de pago' });
    var texto = el('textarea', { class: 'entrada', rows: '6', maxlength: '1500', value: x.texto, placeholder: 'Hola {nombre}, gracias por escribirnos…' });
    var fijada = el('input', { type: 'checkbox', checked: x.fijada });
    modal(r ? 'Editar respuesta' : 'Nueva respuesta', el('div', {}, [
      campo('Título', titulo),
      campo('Texto', texto, '{nombre} se reemplaza por el primer nombre del cliente y {telefono} por su número.'),
      el('div', { class: 'campo' }, [el('label', { class: 'casilla' }, [fijada, el('span', { text: 'Fijar como botón en la bandeja (máximo ' + S.maxFijadas + ')' })])]),
      err
    ]), [
      { texto: 'Cancelar' },
      { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
        api('POST', '/crm/api/respuestas', { id: r ? r.id : undefined, titulo: titulo.value, texto: texto.value, fijada: fijada.checked })
          .then(function (d) { S.respuestas = d.respuestas; cerrar(); dibujarRespuestas(); aviso('Respuesta guardada'); })
          .catch(function (e) { err.textContent = e.message; });
      } }
    ]);
  }

  /* ================= Equipo ================= */
  function vistaEquipo() {
    var cont = vaciar(document.getElementById('contenido'));
    var pagina = el('div', { class: 'pagina' });
    pagina.appendChild(el('div', { class: 'pagina-cab' }, [
      el('div', {}, [
        el('h1', { text: 'Equipo' }),
        el('p', { text: 'Los administradores manejan todo. Los agentes atienden chats y contactos, pero no pueden eliminar, exportar ni editar respuestas o usuarios.' })
      ]),
      el('button', { class: 'btn primario', text: '+ Nuevo usuario', onclick: modalUsuario })
    ]));
    pagina.appendChild(el('div', { class: 'tarjeta', id: 'tablaEquipo' }, [el('div', { class: 'vacio', text: 'Cargando…' })]));
    cont.appendChild(pagina);
    api('GET', '/crm/api/usuarios').then(function (d) { dibujarEquipo(d.usuarios); }).catch(function (e) { aviso(e.message, true); });
  }

  function cambiarUsuario(u, cambios, mensaje) {
    return api('POST', '/crm/api/usuario?id=' + u.id, cambios).then(function (d) { if (mensaje) aviso(mensaje); dibujarEquipo(d.usuarios); })
      .catch(function (e) { aviso(e.message, true); api('GET', '/crm/api/usuarios').then(function (d) { dibujarEquipo(d.usuarios); }); });
  }

  function dibujarEquipo(usuarios) {
    var cont = document.getElementById('tablaEquipo');
    if (!cont) return;
    vaciar(cont);
    var cuerpo = el('tbody');
    usuarios.forEach(function (u) {
      var yo = u.id === S.usuario.id;
      var rol = el('select', { class: 'entrada', onchange: function () { cambiarUsuario(u, { rol: rol.value }, 'Rol actualizado'); } }, [
        el('option', { value: 'admin', text: 'Administrador' }), el('option', { value: 'agente', text: 'Agente' })
      ]);
      rol.value = u.rol;
      cuerpo.appendChild(el('tr', { style: u.activo ? '' : 'opacity:.55' }, [
        el('td', {}, [el('div', { style: 'font-weight:600' }, [u.nombre, yo ? el('span', { class: 'sub', text: ' (vos)' }) : null]), el('div', { class: 'sub', text: u.email })]),
        el('td', {}, [rol]),
        el('td', { class: 'ocultar-movil' }, [el('span', { class: 'chip ' + (u.activo ? 'etapa-ganado' : 'etapa-perdido'), text: u.activo ? 'Activo' : 'Desactivado' })]),
        el('td', { class: 'ocultar-movil sub', text: u.ultimoAcceso ? new Date(u.ultimoAcceso).toLocaleString('es-AR') : 'Nunca' }),
        el('td', {}, [el('div', { class: 'acciones' }, [
          el('button', { class: 'btn chico', text: 'Cambiar contraseña', onclick: function () { modalClaveDe(u); } }),
          yo ? null : el('button', { class: 'btn chico' + (u.activo ? ' peligro' : ''), text: u.activo ? 'Desactivar' : 'Activar', onclick: function () {
            if (u.activo) confirmar('Desactivar usuario', u.nombre + ' no va a poder entrar más al CRM hasta que lo vuelvas a activar.', 'Desactivar', function () { cambiarUsuario(u, { activo: false }, 'Usuario desactivado'); });
            else cambiarUsuario(u, { activo: true }, 'Usuario activado');
          } })
        ])])
      ]));
    });
    cont.appendChild(el('table', { class: 'tabla' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Usuario' }), el('th', { text: 'Rol' }), el('th', { class: 'ocultar-movil', text: 'Estado' }), el('th', { class: 'ocultar-movil', text: 'Último ingreso' }), el('th', {})])]),
      cuerpo
    ]));
  }

  function modalUsuario() {
    var err = el('div', { class: 'error' });
    var nombre = el('input', { class: 'entrada', maxlength: '60' });
    var email = el('input', { class: 'entrada', type: 'email' });
    var clave = el('input', { class: 'entrada', type: 'text', autocomplete: 'off' });
    var rol = el('select', { class: 'entrada' }, [el('option', { value: 'agente', text: 'Agente' }), el('option', { value: 'admin', text: 'Administrador' })]);
    modal('Nuevo usuario', el('div', {}, [
      campo('Nombre', nombre), campo('Email', email),
      campo('Contraseña inicial', clave, 'Mínimo ' + S.claveMinima + ' caracteres. Pasásela por privado y pedile que la cambie al entrar.'),
      campo('Rol', rol), err
    ]), [
      { texto: 'Cancelar' },
      { texto: 'Crear usuario', clase: 'primario', accion: function (cerrar) {
        api('POST', '/crm/api/usuarios', { nombre: nombre.value, email: email.value, clave: clave.value, rol: rol.value })
          .then(function (d) { cerrar(); aviso('Usuario creado'); dibujarEquipo(d.usuarios); })
          .catch(function (e) { err.textContent = e.message; });
      } }
    ]);
  }

  function modalClaveDe(u) {
    var err = el('div', { class: 'error' });
    var clave = el('input', { class: 'entrada', type: 'text', autocomplete: 'off' });
    modal('Nueva contraseña para ' + u.nombre, el('div', {}, [campo('Nueva contraseña', clave, 'Mínimo ' + S.claveMinima + ' caracteres. Se cierran sus sesiones abiertas.'), err]), [
      { texto: 'Cancelar' },
      { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
        api('POST', '/crm/api/usuario?id=' + u.id, { clave: clave.value })
          .then(function (d) {
            cerrar(); aviso('Contraseña cambiada');
            if (u.id === S.usuario.id) { S.usuario = null; iniciar(); } else dibujarEquipo(d.usuarios);
          })
          .catch(function (e) { err.textContent = e.message; });
      } }
    ]);
  }

  function modalMiClave() {
    var err = el('div', { class: 'error' });
    var actual = el('input', { class: 'entrada', type: 'password', autocomplete: 'current-password' });
    var nueva = el('input', { class: 'entrada', type: 'password', autocomplete: 'new-password' });
    modal('Cambiar mi contraseña', el('div', {}, [campo('Contraseña actual', actual), campo('Nueva contraseña', nueva, 'Mínimo ' + S.claveMinima + ' caracteres. Se cierran tus otras sesiones.'), err]), [
      { texto: 'Cancelar' },
      { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
        api('POST', '/crm/api/mi-clave', { actual: actual.value, nueva: nueva.value })
          .then(function () { cerrar(); aviso('Contraseña cambiada'); })
          .catch(function (e) { err.textContent = e.message; });
      } }
    ]);
  }

  /* ================= Arranque ================= */
  function iniciar() {
    clearInterval(temporizador);
    api('GET', '/crm/api/estado').then(function (e) {
      S.etapas = e.etapas; S.maxFijadas = e.maxFijadas; S.claveMinima = e.claveMinima;
      S.usuario = e.usuario;
      if (!e.usuario) { pantallaAcceso(e); return; }
      armarApp();
      api('GET', '/crm/api/ajustes').then(function (d) { aplicarMarca(d.ajustes); }).catch(function () {});
      navegar();
    }).catch(function () {
      vaciar(document.getElementById('raiz')).appendChild(el('div', { class: 'cargando', text: 'No se pudo conectar con el bot. ¿Está encendido?' }));
      setTimeout(iniciar, 5000);
    });
  }
  window.addEventListener('hashchange', function () { if (S.usuario) navegar(); });

  /* ================= API para las demás pantallas (vistas-*.js) ================= */
  window.CRM = {
    vistas: {},
    S: S, el: el, vaciar: vaciar, api: api, aviso: aviso, modal: modal, confirmar: confirmar, campo: campo,
    chipEtapa: chipEtapa, selectEtapa: selectEtapa, editorEtiquetas: editorEtiquetas, esAdmin: esAdmin,
    hora: hora, fechaCorta: fechaCorta, nombreDe: nombreDe, mostrarNumero: mostrarNumero,
    NOMBRE_ETAPA: NOMBRE_ETAPA, NOMBRE_ORIGEN: NOMBRE_ORIGEN, aplicarMarca: aplicarMarca,
    vistaRespuestas: vistaRespuestas, guardarContacto: guardarContacto,
    cadaTanto: function (fn, ms) { clearInterval(temporizador); temporizador = setInterval(function () { if (!document.hidden && !document.querySelector('.fondo-modal')) fn(); }, ms); },
    pesos: function (n) { return '$ ' + Number(n || 0).toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); },
    fecha: function (iso) { return iso ? new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—'; },
    fechaHora: function (iso) { return iso ? new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'; },
    pestanas: function (opciones, activa, alCambiar) {
      var cont = el('div', { class: 'pestanas pestanas-pagina' });
      opciones.forEach(function (o) {
        cont.appendChild(el('button', { class: 'pestana' + (o[0] === activa ? ' activa' : ''), onclick: function () {
          Array.prototype.forEach.call(cont.children, function (b) { b.classList.remove('activa'); });
          this.classList.add('activa');
          alCambiar(o[0]);
        } }, [o[1]]));
      });
      return cont;
    },
    cabecera: function (titulo, descripcion, acciones) {
      return el('div', { class: 'pagina-cab' }, [
        el('div', {}, [el('h1', { text: titulo }), descripcion ? el('p', { text: descripcion }) : null]),
        el('div', { class: 'grupo' }, acciones || [])
      ]);
    },
    tabla: function (columnas, filas, vacio) {
      if (!filas.length) return el('div', { class: 'vacio', text: vacio || 'No hay datos todavía.' });
      return el('table', { class: 'tabla' }, [
        el('thead', {}, [el('tr', {}, columnas.map(function (c) { return el('th', { text: c }); }))]),
        el('tbody', {}, filas.map(function (f) { return el('tr', {}, f.map(function (c) { return el('td', {}, [c === null || c === undefined ? '' : (typeof c === 'object' ? c : String(c))]); })); }))
      ]);
    },
    subir: function (archivo, publico) {
      return fetch('/crm/api/archivos?publico=' + (publico ? '1' : '0') + '&nombre=' + encodeURIComponent(archivo.name), {
        method: 'POST', credentials: 'same-origin', headers: { 'X-CRM': '1', 'Content-Type': archivo.type || 'application/octet-stream' }, body: archivo
      }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'No se pudo subir'); return d; }); });
    }
  };
  document.addEventListener('DOMContentLoaded', iniciar);
})();
