/* Landings: lista, editor con vista previa, Meta (Pixel + token) y resultados */
(function () {
  'use strict';
  var C = window.CRM, el = C.el, api = C.api, aviso = C.aviso;
  function err(e) { aviso(e.message, true); }
  function seccion(titulo, contenido, extra) {
    return el('section', { class: 'tarjeta seccion' }, [el('div', { class: 'seccion-cab' }, [el('h2', { text: titulo }), extra || null]), contenido]);
  }
  function entrada(attrs) { return el('input', Object.assign({ class: 'entrada' }, attrs)); }
  function copiar(texto, msj) { navigator.clipboard.writeText(texto).then(function () { aviso(msj || 'Copiado'); }); }

  var NOMBRE_BLOQUE = {
    encabezado: 'Encabezado', texto: 'Texto', imagen: 'Imagen', video: 'Video', lista: 'Beneficios', testimonio: 'Testimonio',
    preguntas: 'Preguntas frecuentes', formulario: 'Formulario', boton_whatsapp: 'Botón de WhatsApp', boton_compra: 'Botón de compra',
    producto: 'Producto', destacado: 'Caja destacada', registro_rapido: 'Registro rápido (un dato)', confianza: 'Íconos de confianza', pie: 'Pie de página'
  };
  var ICONOS = [['regalo', 'Regalo'], ['rayo', 'Rayo'], ['estrella', 'Estrella'], ['escudo', 'Escudo'], ['soporte', 'Auriculares'], ['reloj', 'Reloj'], ['camion', 'Envío'], ['check', 'Tilde'], ['candado', 'Candado'], ['corazon', 'Corazón'], ['etiqueta', 'Etiqueta de precio'], ['chat', 'Chat']];
  var BLOQUE_NUEVO = {
    destacado: { icono: 'regalo', texto: '**Envío gratis** en tu primera compra' },
    registro_rapido: { campo: 'Tu nombre', boton: 'Continuar por WhatsApp', mensaje: 'Hola! Soy {nombre} y quiero más información.', nota: 'Datos seguros · Gratis' },
    confianza: { items: [{ icono: 'rayo', texto: 'Respuesta rápida' }, { icono: 'soporte', texto: 'Soporte 24/7' }, { icono: 'escudo', texto: 'Datos protegidos' }] },
    encabezado: { etiqueta: '', titulo: 'Título', subtitulo: '', boton: '', accion: 'whatsapp', mensaje: '', url: '' },
    texto: { texto: 'Escribí tu texto acá.' }, imagen: { imagen: '', alt: '' }, video: { url: '', titulo: '' },
    lista: { titulo: '¿Por qué elegirnos?', items: ['Beneficio'] }, testimonio: { texto: 'Muy buena atención.', autor: 'Cliente' },
    preguntas: { items: [{ p: '¿Pregunta?', r: 'Respuesta.' }] },
    formulario: { titulo: 'Dejanos tus datos', boton: 'Enviar', pedirEmail: false, mensajeExito: '¡Gracias! Te contactamos pronto.', etiqueta: '' },
    boton_whatsapp: { texto: 'Escribinos por WhatsApp', mensaje: 'Hola! Quiero más información.' },
    boton_compra: { texto: 'Comprar ahora', url: '', mensaje: 'Hola! Quiero comprar.' },
    producto: { nombre: 'Producto', precio: '$ 0', descripcion: '', imagen: '', boton: 'Comprar por WhatsApp', url: '' },
    pie: { texto: '© Todos los derechos reservados.' }
  };
  function resumenBloque(b) { return b.titulo || b.texto || b.nombre || b.url || (b.items && b.items[0] && (b.items[0].p || b.items[0])) || ''; }
  function chipEstado(l) {
    if (l.archivada) return el('span', { class: 'chip', text: 'Archivada' });
    return el('span', { class: 'chip ' + (l.estado === 'publicada' ? 'chip-ok' : ''), text: l.estado === 'publicada' ? 'Publicada v' + l.version : 'Borrador' });
  }

  C.vistas.landings = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    cont.appendChild(pagina);
    var datos = null;
    var verArchivadas = false;
    var idHash = (location.hash.split('?id=')[1] || '');

    function cargar() {
      return api('GET', '/crm/api/landings').then(function (d) {
        datos = d;
        if (idHash) { var id = idHash; idHash = ''; return abrir(Number(id)); }
        listado();
      }).catch(err);
    }

    function eliminar(l, despues) {
      C.confirmar('Eliminar landing', '"' + l.nombre + '" se borra para siempre, con sus clics y su historial de eventos. Los contactos que llegaron por ella se conservan. No se puede deshacer.', 'Eliminar', function () {
        api('POST', '/crm/api/landings/eliminar?id=' + l.id).then(function () { aviso('Landing eliminada'); history.replaceState(null, '', '#/landings'); (despues || cargar)(); }).catch(err);
      });
    }
    function cambiarEstado(l, accion) {
      return api('POST', '/crm/api/landing/estado', { id: l.id, accion: accion });
    }

    /* ---------- Lista ---------- */
    function listado() {
      C.vaciar(pagina);
      history.replaceState(null, '', '#/landings');
      pagina.appendChild(C.cabecera('Landings', 'Páginas para tus anuncios: se arman por bloques, se publican y se miden sin tocar código.', [
        el('label', { class: 'casilla' }, [el('input', { type: 'checkbox', checked: verArchivadas, onchange: function () { verArchivadas = this.checked; listado(); } }), 'Ver archivadas'])
      ]));
      if (!datos.whatsapp) pagina.appendChild(el('div', { class: 'alerta-caja', text: 'Los botones y el enlace para el anuncio necesitan un número de WhatsApp: vinculá WhatsApp o cargalo en Configuración → Número de WhatsApp.' }));

      if (C.esAdmin()) {
        var nombre = entrada({ maxlength: '80', placeholder: 'Ej.: Promo diciembre' });
        var plantilla = el('select', { class: 'entrada' }, datos.plantillas.map(function (p) { return el('option', { value: p.id, text: p.nombre }); }));
        var crear = el('button', { class: 'btn primario', text: 'Crear', onclick: function () {
          crear.disabled = true;
          api('POST', '/crm/api/landings', { nombre: nombre.value, plantilla: plantilla.value })
            .then(function (d) { aviso('Landing creada'); abrir(d.landing.id); })
            .catch(function (e) { crear.disabled = false; err(e); });
        } });
        nombre.addEventListener('keydown', function (e) { if (e.key === 'Enter') crear.click(); });
        pagina.appendChild(seccion('Nueva landing', el('div', { class: 'fila-nueva' }, [C.campo('Nombre', nombre), C.campo('Plantilla', plantilla), crear])));
      }

      var visibles = datos.landings.filter(function (l) { return l.archivada === verArchivadas; });
      pagina.appendChild(el('div', { class: 'tarjeta scroll-x' }, [C.tabla(['Landing', 'Estado', 'Visitas', 'Clics', 'Registros', 'Meta', 'Actualizada', ''], visibles.map(function (l) {
        return [
          el('div', {}, [
            C.esAdmin() ? el('a', { href: '#/landings?id=' + l.id, text: l.nombre, onclick: function (e) { e.preventDefault(); abrir(l.id); } }) : el('b', { text: l.nombre }),
            el('div', {}, [el('a', { href: '/p/' + l.slug, target: '_blank', rel: 'noopener', class: 'sub', text: '/p/' + l.slug })])
          ]),
          chipEstado(l),
          l.visitas, l.clics, l.registros,
          l.meta.activo ? el('span', { class: 'chip chip-ok', text: 'CAPI activa' }) : l.pixelId ? el('span', { class: 'chip', text: 'Solo Pixel' }) : el('span', { class: 'sub', text: '—' }),
          C.fechaHora(l.actualizado),
          el('div', { class: 'acciones' }, C.esAdmin() ? [
            el('button', { class: 'btn chico', text: 'Editar', onclick: function () { abrir(l.id); } }),
            el('button', { class: 'btn chico', text: 'Duplicar', onclick: function () {
              api('POST', '/crm/api/landings', { nombre: l.nombre + ' (copia)', duplicarDe: l.id }).then(function () { aviso('Landing duplicada'); cargar(); }).catch(err);
            } }),
            el('button', { class: 'btn chico', text: l.archivada ? 'Restaurar' : 'Archivar', onclick: function () { cambiarEstado(l, l.archivada ? 'restaurar' : 'archivar').then(cargar).catch(err); } }),
            el('button', { class: 'btn chico peligro', text: 'Eliminar', onclick: function () { eliminar(l); } })
          ] : [el('a', { class: 'btn chico', href: '/p/' + l.slug, target: '_blank', rel: 'noopener', text: 'Abrir ↗' })])
        ];
      }), verArchivadas ? 'No hay landings archivadas.' : 'Todavía no hay landings. Creá la primera desde una plantilla.')]));
      pagina.appendChild(el('p', { class: 'ayuda', text: 'Mientras el CRM corra solo en esta computadora, las landings y los enlaces se abren únicamente desde acá. En el servidor van a tener una dirección pública para tus anuncios.' }));
    }

    /* ---------- Editor ---------- */
    function abrir(id) {
      return api('GET', '/crm/api/landing?id=' + id).then(function (d) { editor(d.landing, d); }).catch(function (e) { err(e); listado(); });
    }

    function editor(l, extra) {
      C.vaciar(pagina);
      history.replaceState(null, '', '#/landings?id=' + l.id);
      var b = l.borrador; // { bloques, color, tema, seo }
      var pestana = 'editor';
      var estadoGuardado = el('span', { class: 'sub' });
      var cab = el('div', { class: 'editor-cab' });
      var cuerpo = el('div');
      pagina.appendChild(cab);
      pagina.appendChild(C.pestanas([['editor', 'Editor'], ['meta', 'Meta (Pixel y token)'], ['resultados', 'Resultados']], pestana, function (p) { pestana = p; dibujar(); }));
      pagina.appendChild(cuerpo);

      function dibujarCab() {
        C.vaciar(cab).appendChild(el('div', { class: 'fila editor-barra' }, [
          el('div', { class: 'grupo' }, [
            el('button', { class: 'btn', text: '← Landings', onclick: function () { cargar(); } }),
            el('b', { class: 'titulo-editor', text: l.nombre }), chipEstado(l),
            l.cambiosSinPublicar ? el('span', { class: 'chip chip-aviso', text: 'Cambios sin publicar' }) : null,
            estadoGuardado
          ]),
          el('div', { class: 'grupo' }, [
            el('button', { class: 'btn', text: 'Guardar borrador', onclick: function () { guardar(true); } }),
            el('button', { class: 'btn primario', text: l.estado === 'publicada' ? 'Publicar cambios' : 'Publicar', onclick: function () {
              guardar(false).then(function () { return cambiarEstado(l, 'publicar'); }).then(function (r) { l = r.landing; aviso('Landing publicada (versión ' + l.version + ')'); dibujarCab(); recargarVista(); }).catch(err);
            } }),
            l.estado === 'publicada' ? el('a', { class: 'btn', href: '/p/' + l.slug, target: '_blank', rel: 'noopener', text: 'Ver publicada ↗' }) : null,
            el('button', { class: 'btn', text: '⋯', title: 'Más acciones', onclick: function (e) { e.stopPropagation(); masAcciones(); } })
          ])
        ]));
      }
      function masAcciones() {
        var cerrar = C.modal('Acciones', el('div', { class: 'lista-acciones' }, [
          l.estado === 'publicada' ? el('button', { class: 'btn', text: 'Despublicar (vuelve a borrador)', onclick: function () { cerrar(); cambiarEstado(l, 'despublicar').then(function (r) { l = r.landing; dibujarCab(); aviso('Ahora es un borrador'); }).catch(err); } }) : null,
          el('button', { class: 'btn', text: 'Duplicar', onclick: function () { cerrar(); api('POST', '/crm/api/landings', { nombre: l.nombre + ' (copia)', duplicarDe: l.id }).then(function (r) { aviso('Duplicada'); abrir(r.landing.id); }).catch(err); } }),
          el('button', { class: 'btn', text: l.archivada ? 'Restaurar' : 'Archivar', onclick: function () { cerrar(); cambiarEstado(l, l.archivada ? 'restaurar' : 'archivar').then(function (r) { l = r.landing; dibujarCab(); }).catch(err); } }),
          el('button', { class: 'btn peligro', text: 'Eliminar landing', onclick: function () { cerrar(); eliminar(l); } })
        ]));
      }

      var temporizador = null;
      function programarGuardado() {
        estadoGuardado.textContent = 'Guardando…';
        clearTimeout(temporizador);
        temporizador = setTimeout(function () { guardar(true); }, 700);
      }
      function guardar(silencioso) {
        clearTimeout(temporizador);
        var nombre = pagina.querySelector('#landNombre'), slug = pagina.querySelector('#landSlug');
        return api('POST', '/crm/api/landing/guardar', { id: l.id, nombre: nombre ? nombre.value : l.nombre, slug: slug ? slug.value : l.slug, borrador: b })
          .then(function (r) {
            var cambioSlug = r.landing.slug !== l.slug;
            l = r.landing; estadoGuardado.textContent = 'Borrador guardado';
            if (slug && cambioSlug) slug.value = l.slug;
            if (!silencioso) aviso('Borrador guardado');
            dibujarCab(); recargarVista();
          })
          .catch(function (e) { estadoGuardado.textContent = ''; err(e); throw e; });
      }

      var marco = null;
      function recargarVista() { if (marco) marco.src = '/p/' + l.slug + '?vista=borrador&t=' + Date.now(); }

      function dibujar() {
        C.vaciar(cuerpo);
        marco = null;
        if (pestana === 'editor') return vistaEditor();
        if (pestana === 'meta') return vistaMeta();
        vistaResultados();
      }

      /* ----- Editor de bloques + vista previa ----- */
      function vistaEditor() {
        var sub = 'bloques';
        var panel = el('div');
        var subPestanas = C.pestanas([['bloques', 'Bloques'], ['ajustes', 'Ajustes']], sub, function (p) { sub = p; pintarPanel(); });
        marco = el('iframe', { class: 'vista-marco', title: 'Vista previa de la landing' });
        var contMarco = el('div', { class: 'vista-cont celular' }, [marco]);
        var dispositivos = C.pestanas([['celular', 'Celular'], ['tablet', 'Tablet'], ['escritorio', 'Escritorio']], 'celular', function (dsp) { contMarco.className = 'vista-cont ' + dsp; });
        cuerpo.appendChild(el('div', { class: 'editor-landing2' }, [
          el('div', { class: 'tarjeta seccion panel-editor' }, [subPestanas, panel]),
          el('div', { class: 'tarjeta seccion' }, [dispositivos, contMarco])
        ]));
        recargarVista();

        function pintarPanel() {
          C.vaciar(panel);
          if (sub === 'bloques') panelBloques(); else panelAjustes();
        }
        function txt(obj, k, etiqueta, largo, area, ayuda) {
          var i = el(area ? 'textarea' : 'input', { class: 'entrada', maxlength: String(largo), value: obj[k] || '' });
          i.addEventListener('input', function () { obj[k] = i.value; programarGuardado(); });
          return C.campo(etiqueta, i, ayuda);
        }
        function check(obj, k, etiqueta) {
          var i = el('input', { type: 'checkbox', checked: !!obj[k], onchange: function () { obj[k] = i.checked; programarGuardado(); } });
          return el('label', { class: 'casilla' }, [i, etiqueta]);
        }
        function imagen(obj, k, etiqueta) {
          var vista = el('div', { class: 'img-vista' });
          var archivo = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', class: 'oculto' });
          archivo.addEventListener('change', function () {
            if (!archivo.files[0]) return;
            C.subir(archivo.files[0], true).then(function (a) { obj[k] = a.id; pintar(); programarGuardado(); }).catch(err);
          });
          function pintar() {
            C.vaciar(vista);
            if (obj[k]) vista.appendChild(el('img', { src: '/archivos/' + obj[k], alt: '' }));
            vista.appendChild(el('label', { class: 'btn chico' }, [obj[k] ? 'Cambiar' : 'Elegir imagen', archivo]));
            if (obj[k]) vista.appendChild(el('button', { class: 'btn chico fantasma', text: 'Quitar', onclick: function () { obj[k] = ''; pintar(); programarGuardado(); } }));
          }
          pintar();
          return C.campo(etiqueta || 'Imagen', vista);
        }
        function selIcono(obj, k, etiqueta) {
          var s = el('select', { class: 'entrada' }, ICONOS.map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
          s.value = obj[k] || 'check';
          s.addEventListener('change', function () { obj[k] = s.value; programarGuardado(); });
          return etiqueta ? C.campo(etiqueta, s) : s;
        }
        function items(obj, etiqueta) {
          var a = el('textarea', { class: 'entrada', value: (obj.items || []).join('\n') });
          a.addEventListener('input', function () { obj.items = a.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); programarGuardado(); });
          return C.campo(etiqueta + ' (uno por línea)', a);
        }
        function campos(x) {
          switch (x.tipo) {
            case 'encabezado':
              var accion = el('select', { class: 'entrada' }, [['whatsapp', 'Abrir WhatsApp'], ['formulario', 'Ir al formulario'], ['url', 'Abrir un enlace']].map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
              accion.value = x.accion || 'whatsapp';
              var extraAccion = el('div');
              function pintarAccion() {
                C.vaciar(extraAccion);
                if (accion.value === 'whatsapp') extraAccion.appendChild(txt(x, 'mensaje', 'Mensaje precargado', 300, false, 'Vacío = el mensaje de la pestaña Meta.'));
                if (accion.value === 'url') extraAccion.appendChild(txt(x, 'url', 'Enlace (https://…)', 500));
              }
              accion.addEventListener('change', function () { x.accion = accion.value; pintarAccion(); programarGuardado(); });
              pintarAccion();
              return [txt(x, 'etiqueta', 'Etiqueta arriba del título (opcional)', 40, false, 'Ej.: Inscripción abierta'), txt(x, 'titulo', 'Título', 150, false, 'Poné una palabra entre asteriscos para resaltarla: Sumate en *segundos*'), txt(x, 'subtitulo', 'Subtítulo', 300, true), imagen(x, 'imagen'), txt(x, 'boton', 'Texto del botón (vacío = sin botón)', 60), C.campo('Al tocar el botón', accion), extraAccion];
            case 'texto': return [txt(x, 'texto', 'Texto', 3000, true)];
            case 'imagen': return [imagen(x, 'imagen'), txt(x, 'alt', 'Descripción de la imagen', 150)];
            case 'video': return [txt(x, 'titulo', 'Título (opcional)', 150), txt(x, 'url', 'Enlace de YouTube o Vimeo', 300, false, 'Ej.: https://www.youtube.com/watch?v=…')];
            case 'lista': return [txt(x, 'titulo', 'Título', 150), items(x, 'Beneficios')];
            case 'testimonio': return [txt(x, 'texto', 'Testimonio', 600, true), txt(x, 'autor', 'Autor', 80)];
            case 'preguntas':
              var a = el('textarea', { class: 'entrada alto', value: (x.items || []).map(function (q) { return q.p + '\n' + q.r; }).join('\n\n') });
              a.addEventListener('input', function () {
                x.items = a.value.split(/\n\s*\n/).map(function (bl) { var ls = bl.trim().split('\n'); return { p: ls[0] || '', r: ls.slice(1).join('\n') }; }).filter(function (q) { return q.p; });
                programarGuardado();
              });
              return [C.campo('Preguntas', a, 'Primera línea: la pregunta. Debajo: la respuesta. Una línea en blanco entre preguntas.')];
            case 'formulario':
              return [txt(x, 'titulo', 'Título', 150), txt(x, 'boton', 'Texto del botón', 60), txt(x, 'mensajeExito', 'Mensaje al enviar', 300), txt(x, 'etiqueta', 'Etiqueta extra para el contacto', 30), check(x, 'pedirEmail', 'Pedir email'),
                el('p', { class: 'ayuda', text: 'Pide nombre, WhatsApp y permiso para contactarlo. Crea el contacto y avisa a Meta el registro.' })];
            case 'boton_whatsapp': return [txt(x, 'texto', 'Texto del botón', 60), txt(x, 'mensaje', 'Mensaje precargado', 300)];
            case 'boton_compra': return [txt(x, 'texto', 'Texto del botón', 60), txt(x, 'url', 'Enlace de pago (https://…, ej. Mercado Pago)', 500, false, 'Vacío = abre WhatsApp con el mensaje de abajo.'), txt(x, 'mensaje', 'Mensaje de WhatsApp', 300)];
            case 'producto': return [txt(x, 'nombre', 'Nombre', 120), txt(x, 'precio', 'Precio', 40), txt(x, 'descripcion', 'Descripción', 1000, true), imagen(x, 'imagen'), txt(x, 'boton', 'Texto del botón', 60), txt(x, 'url', 'Enlace de pago (opcional)', 500)];
            case 'destacado': return [selIcono(x, 'icono', 'Ícono'), txt(x, 'texto', 'Texto', 200, false, 'Usá **doble asterisco** para negrita.')];
            case 'registro_rapido': return [txt(x, 'campo', 'Qué dato pedís', 40, false, 'Ej.: Tu nombre'), txt(x, 'boton', 'Texto del botón', 60), txt(x, 'mensaje', 'Mensaje que se abre en WhatsApp', 300, true, '{nombre} se reemplaza por lo que escribió la persona. Al enviarlo, el chat queda asociado a la landing.'), txt(x, 'nota', 'Nota debajo (opcional)', 120)];
            case 'confianza':
              x.items = x.items || [];
              var filas = el('div');
              (function pintarFilas() {
                C.vaciar(filas);
                x.items.forEach(function (it, j) {
                  filas.appendChild(el('div', { class: 'fila-dinamica' }, [selIcono(it, 'icono', ''), (function () {
                    var i = el('input', { class: 'entrada', maxlength: '40', value: it.texto || '' });
                    i.addEventListener('input', function () { it.texto = i.value; programarGuardado(); });
                    return i;
                  })(), el('button', { class: 'btn fantasma chico', text: 'Quitar', onclick: function () { x.items.splice(j, 1); pintarFilas(); programarGuardado(); } })]));
                });
                if (x.items.length < 4) filas.appendChild(el('button', { class: 'btn chico', text: '+ Agregar ícono', onclick: function () { x.items.push({ icono: 'check', texto: 'Nuevo' }); pintarFilas(); programarGuardado(); } }));
              })();
              return [C.campo('Íconos (hasta 4)', filas)];
            case 'pie': return [txt(x, 'texto', 'Texto', 300)];
          }
          return [];
        }
        var abierto = -1;
        function panelBloques() {
          var lista = el('div', { class: 'bloques' });
          panel.appendChild(lista);
          b.bloques.forEach(function (x, i) {
            var cabeza = el('div', { class: 'fila bloque-cab' }, [
              el('button', { class: 'bloque-titulo', onclick: function () { abierto = abierto === i ? -1 : i; pintarPanel(); } }, [
                el('b', { text: NOMBRE_BLOQUE[x.tipo] }), el('span', { class: 'sub', text: ' ' + String(resumenBloque(x)).slice(0, 40) })
              ]),
              el('div', { class: 'grupo' }, [
                el('button', { class: 'btn fantasma chico', text: '↑', title: 'Subir', disabled: i === 0, onclick: function () { b.bloques.splice(i - 1, 0, b.bloques.splice(i, 1)[0]); abierto = i - 1; pintarPanel(); programarGuardado(); } }),
                el('button', { class: 'btn fantasma chico', text: '↓', title: 'Bajar', disabled: i === b.bloques.length - 1, onclick: function () { b.bloques.splice(i + 1, 0, b.bloques.splice(i, 1)[0]); abierto = i + 1; pintarPanel(); programarGuardado(); } }),
                el('button', { class: 'btn fantasma chico', text: 'Quitar', onclick: function () { b.bloques.splice(i, 1); abierto = -1; pintarPanel(); programarGuardado(); } })
              ])
            ]);
            lista.appendChild(el('div', { class: 'bloque' + (abierto === i ? ' abierto' : '') }, [cabeza, abierto === i ? el('div', { class: 'bloque-cuerpo' }, campos(x)) : null]));
          });
          var tipo = el('select', { class: 'entrada' }, Object.keys(NOMBRE_BLOQUE).map(function (k) { return el('option', { value: k, text: NOMBRE_BLOQUE[k] }); }));
          panel.appendChild(el('div', { class: 'fila-dinamica' }, [tipo, el('button', { class: 'btn', text: 'Agregar bloque', onclick: function () {
            b.bloques.push(Object.assign({ tipo: tipo.value }, JSON.parse(JSON.stringify(BLOQUE_NUEVO[tipo.value]))));
            abierto = b.bloques.length - 1; pintarPanel(); programarGuardado();
          } })]));
        }
        function panelAjustes() {
          var nombre = entrada({ id: 'landNombre', maxlength: '80', value: l.nombre });
          var slug = entrada({ id: 'landSlug', maxlength: '50', value: l.slug });
          nombre.addEventListener('input', programarGuardado);
          slug.addEventListener('change', programarGuardado);
          var color = entrada({ type: 'color', class: 'entrada color', value: b.color });
          color.addEventListener('input', function () { b.color = color.value; programarGuardado(); });
          var tema = el('select', { class: 'entrada' }, [el('option', { value: 'oscuro', text: 'Oscuro' }), el('option', { value: 'claro', text: 'Claro' })]);
          tema.value = b.tema;
          tema.addEventListener('change', function () { b.tema = tema.value; programarGuardado(); });
          b.seo = b.seo || {};
          panel.appendChild(el('div', {}, [
            el('h3', { text: 'Página' }), el('div', { class: 'grilla-campos' }, [C.campo('Nombre', nombre), C.campo('Dirección (/p/…)', slug)]),
            el('h3', { text: 'Estilo' }), el('div', { class: 'grilla-campos' }, [C.campo('Color principal', color), C.campo('Fondo', tema)]),
            el('h3', { text: 'Buscadores y redes' }),
            txt(b.seo, 'titulo', 'Título (SEO)', 120), txt(b.seo, 'descripcion', 'Descripción (SEO)', 300, true),
            imagen(b.seo, 'imagen', 'Imagen para compartir'), imagen(b.seo, 'favicon', 'Ícono (favicon)'),
            el('h3', { text: 'Privacidad' }),
            check(b.seo, 'consentimiento', 'Pedir consentimiento antes de cargar el Pixel (recomendado)'),
            txt(b.seo, 'politica', 'Enlace a la política de privacidad', 500)
          ]));
        }
        pintarPanel();
      }

      /* ----- Meta: Pixel + Conversions API ----- */
      function vistaMeta() {
        var m = l.meta;
        var enlaceAnuncio = extra.origen + '/w/' + l.slug;
        var enlacePagina = extra.origen + '/p/' + l.slug;
        var pixel = entrada({ inputmode: 'numeric', maxlength: '20', value: l.pixelId || '', placeholder: 'Ej.: 1234567890123456' });
        var token = entrada({ type: 'password', autocomplete: 'off', maxlength: '600', placeholder: m.tokenGuardado ? '•••••••••• ' + m.tokenFinal + ' (guardado)' : 'Pegá el token de acceso' });
        var prueba = entrada({ maxlength: '40', value: m.testCode || '', placeholder: 'Ej.: TEST12345' });
        var activo = el('input', { type: 'checkbox', checked: m.activo });
        var mensaje = el('textarea', { class: 'entrada', maxlength: '300', value: m.mensaje || '' });
        var objetivo = el('select', { class: 'entrada' }, [el('option', { value: 'ventas', text: 'Nuevas ventas (solo la primera compra)' }), el('option', { value: 'valor', text: 'Valor de compras (cada venta con su monto)' })]);
        objetivo.value = m.objetivo;
        var moneda = el('select', { class: 'entrada' }, [el('option', { value: 'ARS', text: 'Pesos argentinos (ARS)' }), el('option', { value: 'USD', text: 'Dólares (USD)' })]);
        moneda.value = m.moneda;
        var evento = el('select', { class: 'entrada' }, [el('option', { value: 'Lead', text: 'Lead' }), el('option', { value: 'CompleteRegistration', text: 'CompleteRegistration' })]);
        evento.value = m.eventoRegistro;
        var resultadoValidar = el('div');
        var DESCRIPCION_EVENTO = {
          PageView: ['Visita a la página (PageView)', 'Cuando alguien abre la landing o el enlace del anuncio. Va por el Pixel y por el servidor con el mismo ID, así Meta la cuenta una sola vez.'],
          Lead: ['Cliente potencial (' + m.eventoRegistro + ')', 'Cuando alguien completa el formulario o escribe por WhatsApp desde el anuncio.'],
          InitiateCheckout: ['Iniciar pago (InitiateCheckout)', 'Cuando cargás una venta con comprobante en Ventas (queda "por verificar").'],
          Purchase: ['Compra (Purchase)', 'Cuando confirmás la venta. Lleva el monto y la moneda.']
        };
        var marcas = {};
        var listaEventos = el('div', { class: 'lista-eventos' }, Object.keys(DESCRIPCION_EVENTO).map(function (k) {
          marcas[k] = el('input', { type: 'checkbox', checked: m.eventos[k] !== false });
          return el('label', { class: 'evento-meta' }, [marcas[k], el('div', {}, [el('b', { text: DESCRIPCION_EVENTO[k][0] }), el('div', { class: 'sub', text: DESCRIPCION_EVENTO[k][1] })])]);
        }));

        function guardarMeta(quitarToken) {
          return api('POST', '/crm/api/landing/meta', {
            id: l.id, pixelId: pixel.value, token: token.value, quitarToken: !!quitarToken, testCode: prueba.value, activo: activo.checked,
            objetivo: objetivo.value, moneda: moneda.value, eventoRegistro: evento.value, mensaje: mensaje.value,
            eventos: Object.keys(marcas).reduce(function (o, k) { o[k] = marcas[k].checked; return o; }, {})
          }).then(function (r) { l = r.landing; aviso('Configuración de Meta guardada'); dibujarCab(); dibujar(); });
        }

        cuerpo.appendChild(el('div', { class: 'dos-col' }, [
          el('div', {}, [
            seccion('Enlaces para el anuncio', el('div', {}, [
              el('p', { class: 'ayuda', text: 'Enlace directo al chat: abre WhatsApp con un código. Cuando la persona escribe, la conversación queda asociada a esta landing y se avisa a Meta el registro.' }),
              el('div', { class: 'fila-copiar' }, [el('code', { class: 'codigo', text: enlaceAnuncio }), el('button', { class: 'btn chico', text: 'Copiar', onclick: function () { copiar(enlaceAnuncio, 'Enlace copiado'); } })]),
              el('p', { class: 'ayuda', text: 'Enlace a la página (cuando esté publicada):' }),
              el('div', { class: 'fila-copiar' }, [el('code', { class: 'codigo', text: enlacePagina }), el('button', { class: 'btn chico', text: 'Copiar', onclick: function () { copiar(enlacePagina, 'Enlace copiado'); } })]),
              C.campo('Mensaje precargado de WhatsApp', mensaje, 'Al final se agrega solo un código corto, por ejemplo [#K7P2QX], para reconocer de qué anuncio viene.')
            ])),
            seccion('Optimización', el('div', {}, [
              el('p', { class: 'ayuda', text: 'Qué aprende la campaña. No cambia las ventas registradas en el CRM.' }),
              C.campo('Objetivo de la landing', objetivo), C.campo('Moneda de los eventos', moneda),
              C.campo('Evento de registro', evento, 'Se envía cuando alguien completa el formulario o escribe desde el anuncio. Purchase se envía cuando confirmás una venta.')
            ])),
            seccion('Eventos que envía el CRM a Meta', el('div', {}, [
              listaEventos,
              el('p', { class: 'ayuda', text: 'Cada evento lleva teléfono, nombre, país, email (si lo tenés), IP, navegador y los identificadores del clic del anuncio, todo con hash. Eso sube la "calidad de coincidencia" que muestra Meta. Se guardan con "Guardar cambios".' })
            ]))
          ]),
          el('div', {}, [
            seccion('Pixel y Conversions API', el('div', {}, [
              el('p', { class: 'ayuda', text: 'Podés repetir el mismo Pixel en varias landings: Meta recibe todo en un solo Pixel y cada landing conserva sus métricas acá.' }),
              C.campo('Pixel ID', pixel, 'En Meta: Administrador de eventos → tu Pixel → Configuración.'),
              C.campo('Token de la Conversions API', token, m.tokenGuardado ? 'Dejalo vacío para no cambiarlo.' : 'En Meta: Administrador de eventos → Configuración → Conversions API → Generar token de acceso.'),
              m.tokenGuardado ? el('button', { class: 'btn chico fantasma', text: 'Borrar token guardado', onclick: function () { guardarMeta(true).catch(err); } }) : null,
              C.campo('Código de eventos de prueba (opcional)', prueba, 'Mientras esté cargado, los eventos van a "Probar eventos" y no cuentan para campañas.'),
              el('label', { class: 'casilla' }, [activo, 'Envío activo (mandar eventos a Meta)']),
              el('div', { class: 'grupo mt' }, [
                el('button', { class: 'btn primario', text: 'Guardar cambios', onclick: function () { guardarMeta(false).catch(err); } }),
                el('button', { class: 'btn', text: 'Validar conexión', onclick: function () {
                  C.vaciar(resultadoValidar).appendChild(el('p', { class: 'sub', text: 'Consultando a Meta…' }));
                  api('POST', '/crm/api/landing/validar-meta', { id: l.id })
                    .then(function (r) { C.vaciar(resultadoValidar).appendChild(el('p', { class: 'txt-ok', text: '✓ Conexión verificada con el Pixel "' + r.nombre + '".' })); })
                    .catch(function (e) { C.vaciar(resultadoValidar).appendChild(el('p', { class: 'txt-mal', text: '✕ ' + e.message })); });
                } })
              ]),
              resultadoValidar,
              el('p', { class: 'ayuda', text: 'Validar usa el Pixel y el token guardados: guardá primero si los cambiaste. El token queda guardado en el CRM y no se vuelve a mostrar.' })
            ]))
          ])
        ]));
      }

      /* ----- Resultados ----- */
      function vistaResultados() {
        function dato(t, v, s) { return el('div', { class: 'tarjeta dato' }, [el('div', { class: 't', text: t }), el('div', { class: 'v', text: String(v) }), s ? el('div', { class: 's', text: s }) : null]); }
        cuerpo.appendChild(el('div', { class: 'grilla-datos' }, [
          dato('Visitas a la página', l.visitas),
          dato('Clics al chat', l.clics, 'desde el enlace o los botones'),
          dato('Conversaciones', l.conversaciones, l.clics ? Math.round(l.conversaciones * 100 / l.clics) + '% de los clics escribió' : ''),
          dato('Registros', l.registros, 'contactos asociados'),
          dato('Compradores', l.compradores, C.pesos(l.valor)),
          dato('Eventos a Meta', l.eventosEnviados, l.eventosError ? l.eventosError + ' con error' : 'sin errores')
        ]));
        var tablas = el('div');
        cuerpo.appendChild(tablas);
        api('GET', '/crm/api/landing/eventos?id=' + l.id).then(function (d) {
          tablas.appendChild(seccion('Historial de eventos enviados a Meta', C.tabla(['Fecha', 'Evento', 'Contacto', 'Valor', 'Estado', 'Detalle'], d.eventos.map(function (e) {
            return [C.fechaHora(e.fecha), e.evento, e.numero ? C.mostrarNumero(e.numero) : '—', e.valor !== null ? C.pesos(e.valor) : '—',
              el('span', { class: 'chip ' + (e.estado === 'enviado' ? 'chip-ok' : e.estado === 'error' ? 'chip-mal' : ''), text: e.estado }), el('span', { class: 'sub', text: e.detalle || '' })];
          }), 'Todavía no se envió ningún evento.')));
          tablas.appendChild(seccion('Clics al chat', C.tabla(['Fecha', 'Código', 'Escribió', 'Contacto'], d.clics.map(function (c) {
            return [C.fechaHora(c.fecha), c.codigo, c.usado ? 'Sí · ' + C.fechaHora(c.usado) : 'No', c.numero ? el('a', { href: '#/bandeja?n=' + encodeURIComponent(c.numero), text: C.mostrarNumero(c.numero) }) : '—'];
          }), 'Todavía no hay clics.')));
        }).catch(err);
      }

      dibujarCab();
      dibujar();
    }
    cargar();
  };
})();
