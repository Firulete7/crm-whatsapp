/* Difusiones, respuestas y reglas, flujos y configuración */
(function () {
  'use strict';
  var C = window.CRM, el = C.el, api = C.api, aviso = C.aviso;
  function err(e) { aviso(e.message, true); }
  function seccion(titulo, contenido, extra) {
    return el('section', { class: 'tarjeta seccion' }, [el('div', { class: 'seccion-cab' }, [el('h2', { text: titulo }), extra || null]), contenido]);
  }
  function entrada(attrs) { return el('input', Object.assign({ class: 'entrada' }, attrs)); }
  function area(valor, attrs) { return el('textarea', Object.assign({ class: 'entrada', value: valor || '' }, attrs || {})); }
  function casilla(texto, marcado) {
    var i = el('input', { type: 'checkbox', checked: marcado });
    var l = el('label', { class: 'casilla' }, [i, texto]);
    l.input = i;
    return l;
  }

  /* ================= Difusiones ================= */
  var ESTADO_DIF = { borrador: 'Borrador', programada: 'Programada', enviando: 'Enviando', pausada: 'Pausada', terminada: 'Terminada', cancelada: 'Cancelada' };
  var CLASE_DIF = { enviando: 'chip-info', programada: 'chip-info', pausada: 'chip-aviso', terminada: 'chip-ok', cancelada: 'chip-mal' };

  C.vistas.difusiones = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var pestana = 'lista';
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Difusiones', 'Mensajes a muchos contactos a la vez, de a uno y con pausas para cuidar tu número.', [
      C.esAdmin() ? el('button', { class: 'btn primario', text: '+ Nueva difusión', onclick: function () { editar(null); } }) : null
    ]));
    pagina.appendChild(el('div', { class: 'alerta-caja' }, [
      el('b', { text: 'Cuidado con el número: ' }),
      'WhatsApp suspende números que mandan mensajes masivos a gente que no los pidió. Por eso solo se envía a contactos que aceptan mensajes (opt-in), con pausas al azar y un tope por día. Cada mensaje lleva al final "respondé BAJA" para darse de baja.'
    ]));
    pagina.appendChild(C.pestanas([['lista', 'Difusiones'], ['formatear', 'Formatear listas']], pestana, function (p) { pestana = p; dibujar(); }));
    pagina.appendChild(cuerpo);

    function dibujar() {
      C.vaciar(cuerpo);
      clearTimeout(pagina._t);
      if (pestana === 'formatear') return formatear();
      api('GET', '/crm/api/difusiones').then(function (d) {
        if (pestana !== 'lista') return;
        C.vaciar(cuerpo);
        if (d.whatsapp !== 'conectado') cuerpo.appendChild(el('div', { class: 'alerta-caja mal', text: 'WhatsApp no está conectado: las difusiones quedan esperando hasta que lo vincules.' }));
        cuerpo.appendChild(el('div', { class: 'tarjeta' }, [C.tabla(['Nombre', 'Estado', 'Progreso', 'Pausa', 'Tope/día', 'Creada', ''], d.difusiones.map(function (x) {
          var hechos = x.enviados + x.errores + x.omitidos;
          return [
            el('div', {}, [el('b', { text: x.nombre }), el('div', { class: 'sub', text: x.mensaje.slice(0, 60) + (x.mensaje.length > 60 ? '…' : '') })]),
            el('span', { class: 'chip ' + (CLASE_DIF[x.estado] || ''), text: ESTADO_DIF[x.estado] + (x.estado === 'programada' && x.programada ? ' · ' + C.fechaHora(x.programada) : '') }),
            x.total ? el('div', {}, [el('div', { class: 'barra-h' }, [el('div', { style: 'width:' + Math.round(hechos * 100 / x.total) + '%' })]),
              el('span', { class: 'sub', text: x.enviados + ' enviados' + (x.errores ? ' · ' + x.errores + ' con error' : '') + (x.omitidos ? ' · ' + x.omitidos + ' omitidos' : '') + ' de ' + x.total })]) : '—',
            x.intervaloMin + '–' + x.intervaloMax + ' s', x.topeDiario, C.fecha(x.creado),
            el('div', { class: 'acciones' }, acciones(x))
          ];
        }), 'Todavía no hay difusiones.')]));
        if (d.difusiones.some(function (x) { return x.estado === 'enviando'; })) pagina._t = setTimeout(function () { if (document.body.contains(pagina) && pestana === 'lista') dibujar(); }, 5000);
      }).catch(err);
    }
    function accion(x, a, texto) {
      return el('button', { class: 'btn chico' + (a === 'iniciar' ? ' primario' : a === 'cancelar' || a === 'eliminar' ? ' peligro' : ''), text: texto, onclick: function () {
        var hacer = function () { api('POST', '/crm/api/difusion/accion?id=' + x.id, { accion: a }).then(function () { aviso('Listo'); dibujar(); }).catch(err); };
        if (a === 'iniciar') C.confirmar('Iniciar difusión', 'Se va a enviar "' + x.nombre + '" a los contactos con opt-in que coinciden con el filtro, de a uno, con pausas de ' + x.intervaloMin + ' a ' + x.intervaloMax + ' segundos y hasta ' + x.topeDiario + ' por día.', 'Iniciar', hacer);
        else if (a === 'cancelar' || a === 'eliminar') C.confirmar(texto + ' difusión', a === 'cancelar' ? 'Los mensajes que faltan no se envían.' : 'Se borra la difusión y su historial.', texto, hacer);
        else hacer();
      } });
    }
    function acciones(x) {
      var b = [el('button', { class: 'btn chico', text: 'Detalle', onclick: function () { detalle(x); } })];
      if (!C.esAdmin()) return b;
      if (x.estado === 'borrador') b.push(el('button', { class: 'btn chico', text: 'Editar', onclick: function () { editar(x); } }), accion(x, 'iniciar', 'Iniciar'));
      if (x.estado === 'enviando' || x.estado === 'programada') b.push(accion(x, 'pausar', 'Pausar'));
      if (x.estado === 'pausada') b.push(accion(x, 'reanudar', 'Reanudar'));
      if (['enviando', 'programada', 'pausada'].indexOf(x.estado) !== -1) b.push(accion(x, 'cancelar', 'Cancelar'));
      if (['borrador', 'terminada', 'cancelada', 'pausada'].indexOf(x.estado) !== -1) b.push(accion(x, 'eliminar', 'Eliminar'));
      return b;
    }
    function detalle(x) {
      api('GET', '/crm/api/difusion?id=' + x.id).then(function (d) {
        var cerrar = C.modal(x.nombre, el('div', {}, [
          el('div', { class: 'texto-doc', text: d.difusion.mensaje }),
          el('div', { class: 'scroll-y' }, [C.tabla(['Contacto', 'Estado', 'Enviado', 'Error'], d.destinos.map(function (t) {
            return [t.nombre || C.mostrarNumero(t.numero), t.estado, t.enviado ? C.fechaHora(t.enviado) : '—', t.error || ''];
          }), 'La lista de destinatarios se arma al iniciar la difusión.')])
        ]), [{ texto: 'Cerrar' }]);
        return cerrar;
      }).catch(err);
    }
    function editar(x) {
      var nombre = entrada({ maxlength: '80', value: x ? x.nombre : '' });
      var mensaje = area(x ? x.mensaje : '', { maxlength: '1200', placeholder: 'Hola {nombre}! ...' });
      var etapa = el('select', { class: 'entrada' }, [el('option', { value: '', text: 'Todas las etapas' })].concat(C.S.etapas.map(function (e) { return el('option', { value: e, text: C.NOMBRE_ETAPA[e] }); })));
      var etiqueta = entrada({ maxlength: '30', placeholder: 'Cualquiera', list: 'etiquetasDif' });
      var dl = el('datalist', { id: 'etiquetasDif' });
      var origen = el('select', { class: 'entrada' }, [['', 'Cualquier origen']].concat(Object.keys(C.NOMBRE_ORIGEN).map(function (k) { return [k, C.NOMBRE_ORIGEN[k]]; })).map(function (o) { return el('option', { value: o[0], text: o[1] }); }));
      var programada = entrada({ type: 'datetime-local' });
      var min = entrada({ type: 'number', min: '10', max: '600', value: String(x ? x.intervaloMin : 20) });
      var max = entrada({ type: 'number', min: '10', max: '600', value: String(x ? x.intervaloMax : 45) });
      var tope = entrada({ type: 'number', min: '1', max: '1000', value: String(x ? x.topeDiario : 150) });
      var alcance = el('div', { class: 'alcance' });
      if (x) {
        etapa.value = x.filtro.etapa || ''; etiqueta.value = x.filtro.etiqueta || ''; origen.value = x.filtro.origen || '';
        if (x.programada) { var f = new Date(x.programada); f.setMinutes(f.getMinutes() - f.getTimezoneOffset()); programada.value = f.toISOString().slice(0, 16); }
      }
      api('GET', '/crm/api/contactos').then(function (d) { d.etiquetas.forEach(function (t) { dl.appendChild(el('option', { value: t })); }); }).catch(function () {});
      function filtro() { return { etapa: etapa.value, etiqueta: etiqueta.value.trim(), origen: origen.value }; }
      function calcular() {
        api('POST', '/crm/api/difusiones/alcance', { filtro: filtro() }).then(function (r) {
          C.vaciar(alcance).appendChild(el('div', {}, [
            el('b', { text: r.cantidad + ' contactos ' }), 'van a recibir el mensaje.',
            r.sinOptIn ? el('div', { class: 'sub', text: r.sinOptIn + ' más coinciden pero no aceptaron mensajes, así que se excluyen.' }) : null,
            r.muestra.length ? el('div', { class: 'sub', text: 'Ej.: ' + r.muestra.join(', ') }) : null
          ]));
        }).catch(err);
      }
      [etapa, origen].forEach(function (s) { s.addEventListener('change', calcular); });
      etiqueta.addEventListener('change', calcular);
      calcular();
      C.modal(x ? 'Editar difusión' : 'Nueva difusión', el('div', {}, [
        C.campo('Nombre', nombre),
        C.campo('Mensaje', mensaje, 'Variables: {nombre} y {telefono}. Al final se agrega solo el aviso para darse de baja.'),
        el('div', { class: 'grilla-campos' }, [C.campo('Etapa', etapa), C.campo('Etiqueta', etiqueta), C.campo('Origen', origen)]), dl,
        alcance,
        el('div', { class: 'grilla-campos' }, [C.campo('Pausa mínima (seg)', min), C.campo('Pausa máxima (seg)', max), C.campo('Tope por día', tope)]),
        C.campo('Programar inicio (opcional)', programada, 'Si lo dejás vacío, empieza apenas la inicies.')
      ]), [{ texto: 'Cancelar' }, { texto: 'Guardar borrador', clase: 'primario', accion: function (cerrar) {
        api('POST', '/crm/api/difusiones', {
          id: x ? x.id : undefined, nombre: nombre.value, mensaje: mensaje.value, filtro: filtro(),
          programada: programada.value ? new Date(programada.value).toISOString() : null,
          intervaloMin: min.value, intervaloMax: max.value, topeDiario: tope.value
        }).then(function () { cerrar(); aviso('Guardada como borrador. Tocá "Iniciar" para enviarla.'); dibujar(); }).catch(err);
      } }]);
    }
    function formatear() {
      var texto = area('', { class: 'entrada alto', placeholder: 'Pegá los números, uno por línea o separados por coma.\nEj.: 011 15 2233-4455\n+54 9 351 123 4567' });
      var pais = el('select', { class: 'entrada' }, [el('option', { value: 'ar', text: 'Argentina (agrega 549 y saca el 0 y el 15)' }), el('option', { value: 'otro', text: 'Ya tienen código de país' })]);
      var etiqueta = entrada({ maxlength: '30', placeholder: 'Ej.: lista-diciembre' });
      var optIn = casilla('Estas personas aceptaron recibir mensajes por WhatsApp (por ejemplo, se anotaron en tu local o web).', false);
      var resultado = el('div');
      function correr(guardar) {
        api('POST', '/crm/api/difusiones/formatear', { texto: texto.value, pais: pais.value, guardar: guardar, etiqueta: etiqueta.value, optIn: optIn.input.checked }).then(function (r) {
          C.vaciar(resultado).appendChild(el('div', {}, [
            el('p', {}, [el('b', { text: r.validos.length + ' números válidos' }), r.invalidos.length ? ' · ' + r.invalidos.length + ' no se pudieron leer' : '']),
            guardar ? el('p', { class: 'txt-ok', text: 'Guardados: ' + r.creados + ' contactos nuevos y ' + r.actualizados + ' actualizados.' }) : null,
            area(r.validos.join('\n'), { readonly: true }),
            r.invalidos.length ? el('p', { class: 'sub', text: 'Sin leer: ' + r.invalidos.join(', ') }) : null,
            el('button', { class: 'btn chico', text: 'Copiar números', onclick: function () { navigator.clipboard.writeText(r.validos.join('\n')).then(function () { aviso('Copiados'); }); } })
          ]));
        }).catch(err);
      }
      cuerpo.appendChild(el('div', { class: 'dos-col' }, [
        seccion('Pegá tu lista', el('div', {}, [
          texto, C.campo('Formato', pais),
          el('button', { class: 'btn', text: 'Formatear', onclick: function () { correr(false); } }),
          C.esAdmin() ? el('div', { class: 'sep' }) : null,
          C.esAdmin() ? C.campo('Etiqueta para identificarlos', etiqueta) : null,
          C.esAdmin() ? optIn : null,
          C.esAdmin() ? el('button', { class: 'btn primario', text: 'Guardar como contactos', onclick: function () { correr(true); } }) : null
        ])),
        seccion('Resultado', resultado)
      ]));
    }
    dibujar();
  };

  /* ================= Respuestas rápidas y reglas automáticas ================= */
  C.vistas.automatizacion = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var pestana = 'respuestas';
    cont.appendChild(pagina);
    pagina.appendChild(C.pestanas([['respuestas', 'Respuestas rápidas'], ['reglas', 'Reglas automáticas']], pestana, function (p) { pestana = p; dibujar(); }));
    pagina.appendChild(cuerpo);
    function dibujar() {
      C.vaciar(cuerpo);
      if (pestana === 'respuestas') return C.vistaRespuestas(cuerpo);
      reglas();
    }
    function reglas() {
      var lista = el('div', { class: 'lista-respuestas' });
      cuerpo.appendChild(C.cabecera('Reglas automáticas', 'Si un mensaje tiene ciertas palabras, el bot responde esto en lugar de la IA. También puede etiquetar o pasar el chat a una persona.', [
        C.esAdmin() ? el('button', { class: 'btn primario', text: '+ Nueva regla', onclick: function () { editar(null); } }) : null
      ]));
      cuerpo.appendChild(lista);
      api('GET', '/crm/api/reglas').then(function (d) {
        if (!d.reglas.length) lista.appendChild(el('div', { class: 'vacio tarjeta', text: 'No hay reglas. Ej.: si escriben "precio" o "cuánto sale", responder con la lista de precios.' }));
        d.reglas.forEach(function (r) {
          lista.appendChild(el('div', { class: 'tarjeta respuesta' }, [
            el('div', { class: 'txt' }, [
              el('b', {}, [r.nombre, el('span', { class: 'chip ' + (r.activa ? 'chip-ok' : ''), text: r.activa ? 'Activa' : 'Pausada' }), el('span', { class: 'chip', text: r.usos + ' usos' })]),
              el('div', { class: 'grupo mt' }, r.palabras.map(function (p) { return el('span', { class: 'chip', text: (r.coincidencia === 'exacta' ? '= ' : '∋ ') + p }); })),
              el('p', { text: r.respuesta }),
              r.etiqueta || r.derivar ? el('div', { class: 'sub', text: [r.etiqueta ? 'Etiqueta: ' + r.etiqueta : '', r.derivar ? 'Pasa el chat a una persona' : ''].filter(Boolean).join(' · ') }) : null
            ]),
            C.esAdmin() ? el('div', { class: 'grupo' }, [
              el('button', { class: 'btn chico', text: 'Editar', onclick: function () { editar(r); } }),
              el('button', { class: 'btn chico peligro', text: 'Eliminar', onclick: function () {
                C.confirmar('Eliminar regla', '"' + r.nombre + '" se borra.', 'Eliminar', function () { api('POST', '/crm/api/reglas/eliminar?id=' + r.id).then(function () { aviso('Regla eliminada'); dibujar(); }).catch(err); });
              } })
            ]) : null
          ]));
        });
      }).catch(err);
    }
    function editar(r) {
      var nombre = entrada({ maxlength: '60', value: r ? r.nombre : '' });
      var palabras = entrada({ value: r ? r.palabras.join(', ') : '', placeholder: 'precio, cuánto sale, costo' });
      var coincidencia = el('select', { class: 'entrada' }, [el('option', { value: 'contiene', text: 'El mensaje contiene alguna palabra' }), el('option', { value: 'exacta', text: 'El mensaje es exactamente esa palabra' })]);
      coincidencia.value = r ? r.coincidencia : 'contiene';
      var respuesta = area(r ? r.respuesta : '', { maxlength: '1500' });
      var etiqueta = entrada({ maxlength: '30', value: r ? r.etiqueta : '' });
      var derivar = casilla('Pasar el chat a una persona (pausa el bot y lo marca pendiente)', r ? r.derivar : false);
      var activa = casilla('Activa', r ? r.activa : true);
      C.modal(r ? 'Editar regla' : 'Nueva regla', el('div', {}, [
        C.campo('Nombre', nombre), C.campo('Palabras clave (separadas por coma)', palabras, 'No importan mayúsculas ni tildes.'), C.campo('Cómo comparar', coincidencia),
        C.campo('Respuesta', respuesta, 'Variables: {nombre} y {telefono}.'), C.campo('Etiqueta a agregar (opcional)', etiqueta), derivar, activa
      ]), [{ texto: 'Cancelar' }, { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
        api('POST', '/crm/api/reglas', { id: r ? r.id : undefined, nombre: nombre.value, palabras: palabras.value, coincidencia: coincidencia.value, respuesta: respuesta.value, etiqueta: etiqueta.value, derivar: derivar.input.checked, activa: activa.input.checked })
          .then(function () { cerrar(); aviso('Regla guardada'); dibujar(); }).catch(err);
      } }]);
    }
    dibujar();
  };

  /* ================= Flujos ================= */
  var TIPO_PASO = { mensaje: 'Enviar mensaje', pregunta: 'Pregunta con opciones', etiqueta: 'Agregar etiqueta', etapa: 'Cambiar etapa', derivar: 'Pasar a una persona', fin: 'Terminar' };

  C.vistas.flujos = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    cont.appendChild(pagina);
    function listado() {
      C.vaciar(pagina);
      pagina.appendChild(C.cabecera('Flujos', 'Conversaciones guiadas: el bot manda mensajes, hace preguntas con opciones y según la respuesta etiqueta, cambia la etapa o deriva a una persona.', [
        C.esAdmin() ? el('button', { class: 'btn primario', text: '+ Nuevo flujo', onclick: function () { editor(null); } }) : null
      ]));
      var lista = el('div', { class: 'lista-respuestas' });
      pagina.appendChild(lista);
      api('GET', '/crm/api/flujos').then(function (d) {
        if (!d.flujos.length) lista.appendChild(el('div', { class: 'vacio tarjeta', text: 'No hay flujos. Ej.: un menú de bienvenida con "1. Precios, 2. Horarios, 3. Hablar con alguien".' }));
        d.flujos.forEach(function (f) {
          lista.appendChild(el('div', { class: 'tarjeta respuesta' }, [
            el('div', { class: 'txt' }, [
              el('b', {}, [f.nombre, el('span', { class: 'chip ' + (f.activo ? 'chip-ok' : ''), text: f.activo ? 'Activo' : 'Pausado' }), el('span', { class: 'chip', text: f.usos + ' usos' })]),
              el('p', { text: (f.disparador === 'primer_mensaje' ? 'Se activa con el primer mensaje de un contacto nuevo' : 'Se activa con: ' + f.palabras.join(', ')) + ' · ' + f.pasos.length + ' pasos' })
            ]),
            C.esAdmin() ? el('div', { class: 'grupo' }, [
              el('button', { class: 'btn chico', text: 'Editar', onclick: function () { editor(f); } }),
              el('button', { class: 'btn chico peligro', text: 'Eliminar', onclick: function () {
                C.confirmar('Eliminar flujo', '"' + f.nombre + '" se borra.', 'Eliminar', function () { api('POST', '/crm/api/flujos/eliminar?id=' + f.id).then(function () { aviso('Flujo eliminado'); listado(); }).catch(err); });
              } })
            ]) : null
          ]));
        });
      }).catch(err);
    }
    function editor(f) {
      var pasos = f ? JSON.parse(JSON.stringify(f.pasos)) : [{ tipo: 'mensaje', texto: '¡Hola {nombre}! Gracias por escribirnos.' }, { tipo: 'pregunta', texto: '¿En qué te ayudamos?', opciones: [{ texto: 'Precios', ir: 'siguiente' }, { texto: 'Hablar con alguien', ir: 'fin' }] }];
      C.vaciar(pagina);
      var nombre = entrada({ maxlength: '60', value: f ? f.nombre : '' });
      var disparador = el('select', { class: 'entrada' }, [el('option', { value: 'palabra', text: 'Cuando el mensaje tiene una palabra clave' }), el('option', { value: 'primer_mensaje', text: 'Con el primer mensaje de un contacto nuevo' })]);
      disparador.value = f ? f.disparador : 'palabra';
      var palabras = entrada({ value: f ? f.palabras.join(', ') : '', placeholder: 'menu, hola, info' });
      var campoPalabras = C.campo('Palabras clave (separadas por coma)', palabras);
      disparador.addEventListener('change', function () { campoPalabras.classList.toggle('oculto', disparador.value !== 'palabra'); });
      campoPalabras.classList.toggle('oculto', disparador.value !== 'palabra');
      var activo = casilla('Activo', f ? f.activo : false);
      var lista = el('div', { class: 'bloques' });
      var agregar = el('select', { class: 'entrada' }, [el('option', { value: '', text: '+ Agregar paso…' })].concat(Object.keys(TIPO_PASO).map(function (k) { return el('option', { value: k, text: TIPO_PASO[k] }); })));
      agregar.addEventListener('change', function () {
        var t = agregar.value; if (!t) return;
        pasos.push(t === 'mensaje' ? { tipo: t, texto: '' } : t === 'pregunta' ? { tipo: t, texto: '', opciones: [{ texto: 'Sí', ir: 'siguiente' }, { texto: 'No', ir: 'fin' }] } : t === 'etiqueta' ? { tipo: t, etiqueta: '' } : t === 'etapa' ? { tipo: t, etapa: 'contactado' } : t === 'derivar' ? { tipo: t, texto: 'Te paso con una persona del equipo 🙌' } : { tipo: t });
        agregar.value = ''; dibujar();
      });
      pagina.appendChild(C.cabecera(f ? 'Editar flujo' : 'Nuevo flujo', 'Los pasos se ejecutan en orden. Una pregunta espera la respuesta (número u opción) y salta a donde le indiques.', [
        el('button', { class: 'btn', text: '← Volver', onclick: listado }),
        el('button', { class: 'btn primario', text: 'Guardar', onclick: function () {
          api('POST', '/crm/api/flujos', { id: f ? f.id : undefined, nombre: nombre.value, disparador: disparador.value, palabras: palabras.value, activo: activo.input.checked, pasos: pasos })
            .then(function () { aviso('Flujo guardado'); listado(); }).catch(err);
        } })
      ]));
      pagina.appendChild(el('div', { class: 'dos-col editor-landing' }, [
        seccion('Pasos', el('div', {}, [lista, agregar])),
        seccion('Disparador', el('div', {}, [C.campo('Nombre', nombre), C.campo('Se activa', disparador), campoPalabras, activo,
          el('p', { class: 'ayuda', text: 'Mientras alguien está dentro de un flujo, la IA no le responde. Si escribe algo largo que no es una opción, sale del flujo y responde la IA.' })]))
      ]));
      function opcionIr(o) {
        var s = el('select', { class: 'entrada' }, [el('option', { value: 'siguiente', text: 'Seguir al paso siguiente' }), el('option', { value: 'fin', text: 'Terminar el flujo' })]
          .concat(pasos.map(function (_, i) { return el('option', { value: String(i + 1), text: 'Ir al paso ' + (i + 1) }); })));
        s.value = String(o.ir);
        s.addEventListener('change', function () { o.ir = /^\d+$/.test(s.value) ? Number(s.value) : s.value; });
        return s;
      }
      function cuerpoPaso(p) {
        if (p.tipo === 'mensaje' || p.tipo === 'derivar') {
          var t = area(p.texto, { maxlength: '1500', placeholder: p.tipo === 'derivar' ? 'Mensaje antes de pasar a una persona (opcional)' : 'Texto del mensaje' });
          t.addEventListener('input', function () { p.texto = t.value; });
          return [t];
        }
        if (p.tipo === 'pregunta') {
          var q = area(p.texto, { maxlength: '1000', placeholder: 'Pregunta' });
          q.addEventListener('input', function () { p.texto = q.value; });
          var ops = el('div', { class: 'lista-filas' });
          function pintar() {
            C.vaciar(ops);
            p.opciones.forEach(function (o, i) {
              var t = entrada({ maxlength: '60', value: o.texto, placeholder: 'Opción ' + (i + 1) });
              t.addEventListener('input', function () { o.texto = t.value; });
              ops.appendChild(el('div', { class: 'fila-dinamica' }, [el('span', { class: 'num', text: (i + 1) + '.' }), t, opcionIr(o),
                el('button', { class: 'btn fantasma chico', text: '✕', disabled: p.opciones.length <= 2, onclick: function () { p.opciones.splice(i, 1); pintar(); } })]));
            });
          }
          pintar();
          return [q, el('div', { class: 'ayuda', text: 'El cliente puede responder con el número o el texto de la opción. Se envían numeradas.' }), ops,
            el('button', { class: 'btn chico', text: '+ Opción', onclick: function () { if (p.opciones.length < 9) { p.opciones.push({ texto: '', ir: 'siguiente' }); pintar(); } } })];
        }
        if (p.tipo === 'etiqueta') { var e = entrada({ maxlength: '30', value: p.etiqueta, placeholder: 'Ej.: interesado' }); e.addEventListener('input', function () { p.etiqueta = e.value; }); return [e]; }
        if (p.tipo === 'etapa') return [C.selectEtapa(p.etapa, function (v) { p.etapa = v; })];
        return [el('p', { class: 'ayuda', text: 'El flujo termina acá.' })];
      }
      function dibujar() {
        C.vaciar(lista);
        pasos.forEach(function (p, i) {
          lista.appendChild(el('div', { class: 'bloque' }, [
            el('div', { class: 'fila bloque-cab' }, [
              el('b', { text: 'Paso ' + (i + 1) + ': ' + TIPO_PASO[p.tipo] }),
              el('div', { class: 'grupo' }, [
                el('button', { class: 'btn fantasma chico', text: '↑', disabled: i === 0, onclick: function () { pasos.splice(i - 1, 0, pasos.splice(i, 1)[0]); dibujar(); } }),
                el('button', { class: 'btn fantasma chico', text: '↓', disabled: i === pasos.length - 1, onclick: function () { pasos.splice(i + 1, 0, pasos.splice(i, 1)[0]); dibujar(); } }),
                el('button', { class: 'btn fantasma chico', text: '✕', onclick: function () { pasos.splice(i, 1); dibujar(); } })
              ])
            ]),
            el('div', { class: 'bloque-cuerpo' }, cuerpoPaso(p))
          ]));
        });
      }
      dibujar();
    }
    listado();
  };

  /* ================= Configuración ================= */
  var DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  var NOMBRE_EVENTO = {
    conversacion_cerrada: 'Cerró una conversación', conversacion_pendiente: 'Marcó pendiente', conversacion_activo: 'Reabrió una conversación',
    etapa: 'Cambió la etapa', contacto_creado: 'Creó un contacto', contacto_eliminado: 'Eliminó un contacto', contactos_importados: 'Importó contactos',
    usuario_creado: 'Creó un usuario', usuario_editado: 'Editó un usuario', venta_creada: 'Cargó una venta', venta_confirmada: 'Confirmó una venta',
    venta_rechazada: 'Rechazó una venta', venta_reembolsada: 'Marcó un reembolso', venta_eliminada: 'Eliminó una venta', cierre_caja: 'Cerró caja',
    lead_landing: 'Nuevo lead de landing', ajustes_guardados: 'Cambió la configuración', difusion_iniciar: 'Inició una difusión', difusion_terminada: 'Terminó una difusión',
    difusion_pausada: 'Difusión pausada', baja: 'Contacto se dio de baja'
  };

  C.vistas.configuracion = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var pestana = 'general';
    var datos = null;
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Configuración', 'Datos del negocio, horario de atención, automatizaciones e integraciones.'));
    pagina.appendChild(C.pestanas([['general', 'General'], ['horario', 'Horario'], ['automatico', 'Automatizaciones'], ['integraciones', 'Integraciones y API'], ['registro', 'Registro de cambios']], pestana, function (p) { pestana = p; dibujar(); }));
    pagina.appendChild(cuerpo);

    function cargar() { return api('GET', '/crm/api/ajustes').then(function (d) { datos = d; dibujar(); }).catch(err); }
    function guardar() {
      return api('POST', '/crm/api/ajustes', datos.ajustes).then(function (d) { datos.ajustes = d.ajustes; C.aplicarMarca(d.ajustes); aviso('Configuración guardada'); cargar(); }).catch(err);
    }
    function botonGuardar() { return el('button', { class: 'btn primario', text: 'Guardar cambios', onclick: guardar }); }
    function dibujar() {
      C.vaciar(cuerpo);
      if (!datos) return;
      var a = datos.ajustes;
      if (pestana === 'general') {
        var nombre = entrada({ maxlength: '60', value: a.nombre, oninput: function () { a.nombre = this.value; } });
        var color = entrada({ type: 'color', class: 'entrada color', value: a.colorPrimario, oninput: function () { a.colorPrimario = this.value; } });
        var numero = entrada({ maxlength: '15', inputmode: 'numeric', value: a.whatsappNumero, placeholder: 'Ej.: 5491122334455', oninput: function () { a.whatsappNumero = this.value; } });
        var w = datos.whatsapp;
        cuerpo.appendChild(el('div', { class: 'dos-col' }, [
          seccion('Marca', el('div', {}, [C.campo('Nombre del negocio', nombre, 'Aparece arriba a la izquierda y en las landings.'), C.campo('Color principal', color),
            C.campo('Número de WhatsApp para landings', numero, 'Con código de país, sin + ni espacios. Si lo dejás vacío se usa el número vinculado.'), botonGuardar()])),
          seccion('WhatsApp', el('div', {}, [
            el('div', { class: 'fila' }, ['Estado', el('span', { class: 'chip ' + (w.estado === 'conectado' ? 'chip-ok' : 'chip-aviso'), text: w.estado === 'conectado' ? 'Conectado' : 'Sin vincular' })]),
            w.telefono ? el('div', { class: 'fila' }, ['Número', el('b', { text: '+' + w.telefono + (w.nombre ? ' · ' + w.nombre : '') })]) : null,
            el('a', { class: 'btn', href: '/panel/conexion', target: '_blank', rel: 'noopener', text: 'Abrir pantalla de conexión ↗' })
          ]))
        ]));
      } else if (pestana === 'horario') {
        var h = a.horario;
        var tabla = el('div', { class: 'horario' }, h.dias.map(function (d, i) {
          var abierto = el('input', { type: 'checkbox', checked: d.abierto, onchange: function () { d.abierto = this.checked; } });
          return el('div', { class: 'fila-dinamica' }, [el('label', { class: 'casilla dia' }, [abierto, DIAS[i]]),
            entrada({ type: 'time', value: d.desde, onchange: function () { d.desde = this.value; } }), 'a',
            entrada({ type: 'time', value: d.hasta, onchange: function () { d.hasta = this.value; } })]);
        }));
        var activo = casilla('Usar horario de atención', h.activo); activo.input.addEventListener('change', function () { h.activo = this.checked; });
        var responder = casilla('Fuera de horario, responder con este mensaje y marcar el chat pendiente (en vez de que conteste la IA)', h.responderFuera);
        responder.input.addEventListener('change', function () { h.responderFuera = this.checked; });
        var mensaje = area(h.mensajeFuera, { maxlength: '600', oninput: function () { h.mensajeFuera = this.value; } });
        var zona = entrada({ value: h.zona, oninput: function () { h.zona = this.value; } });
        cuerpo.appendChild(seccion('Horario de atención', el('div', {}, [
          h.activo ? el('p', { class: 'ayuda', text: 'Ahora mismo estás ' + (datos.dentroDeHorario ? 'dentro' : 'fuera') + ' del horario (según lo último guardado).' }) : null,
          activo, tabla, responder, C.campo('Mensaje fuera de horario', mensaje, 'Se envía como máximo una vez cada 12 horas por contacto.'), C.campo('Zona horaria', zona), botonGuardar()
        ])));
      } else if (pestana === 'automatico') {
        var optIn = casilla('Marcar como "acepta mensajes" a quien nos escribe por WhatsApp', a.optInAuto); optIn.input.addEventListener('change', function () { a.optInAuto = this.checked; });
        var etiquetaOpt = entrada({ maxlength: '30', value: a.etiquetaOptIn, oninput: function () { a.etiquetaOptIn = this.value; } });
        var p = a.playbook;
        var pbActivo = casilla('Enviar un mensaje automático cuando un contacto cambia de etapa', p.activo); pbActivo.input.addEventListener('change', function () { p.activo = this.checked; });
        cuerpo.appendChild(el('div', { class: 'dos-col' }, [
          seccion('Opt-in (permiso para difusiones)', el('div', {}, [optIn, C.campo('Etiqueta para quienes escriben', etiquetaOpt),
            el('p', { class: 'ayuda', text: 'Si alguien responde BAJA, STOP o "no me escriban más", queda sin opt-in y no recibe más difusiones.' }), botonGuardar()])),
          seccion('Playbook por etapa', el('div', {}, [pbActivo].concat(['contactado', 'calificado', 'ganado', 'perdido'].map(function (e) {
            return C.campo('Al pasar a ' + C.NOMBRE_ETAPA[e], area(p[e], { maxlength: '1000', placeholder: 'Vacío = no enviar nada', oninput: function () { p[e] = this.value; } }));
          })).concat([el('p', { class: 'ayuda', text: 'Solo se envía a contactos con opt-in. Variables: {nombre} y {telefono}.' }), botonGuardar()])))
        ]));
      } else if (pestana === 'integraciones') {
        var url = entrada({ value: a.webhookUrl, placeholder: 'https://…', oninput: function () { a.webhookUrl = this.value; } });
        var claveCaja = el('div');
        cuerpo.appendChild(el('div', { class: 'dos-col' }, [
          seccion('Webhook (avisos a otro sistema)', el('div', {}, [
            C.campo('URL', url, 'Recibe un POST JSON en: contacto nuevo, mensaje recibido, cambio de etapa, lead de landing y venta confirmada.'),
            el('div', { class: 'campo' }, [el('label', { text: 'Secreto para validar la firma (cabecera X-CRM-Firma, HMAC-SHA256)' }), el('code', { class: 'codigo', text: datos.webhookSecreto })]),
            el('div', { class: 'grupo' }, [botonGuardar(), el('button', { class: 'btn', text: 'Enviar prueba', onclick: function () { api('POST', '/crm/api/ajustes/probar-webhook', {}).then(function () { aviso('Prueba enviada'); }).catch(err); } })])
          ])),
          seccion('API para cargar contactos', el('div', {}, [
            el('p', { text: datos.apiConfigurada ? 'Hay una clave de API activa.' : 'No hay ninguna clave de API.' }),
            el('div', { class: 'codigo', text: 'POST ' + location.origin + '/api/v1/contactos\nAuthorization: Bearer <clave>\n{"nombre":"Ana","telefono":"11 2233 4455","email":"…","etiquetas":["web"]}' }),
            claveCaja,
            el('div', { class: 'grupo' }, [
              el('button', { class: 'btn primario', text: datos.apiConfigurada ? 'Generar clave nueva' : 'Generar clave', onclick: function () {
                api('POST', '/crm/api/ajustes/api-clave', {}).then(function (r) {
                  datos.apiConfigurada = true;
                  C.vaciar(claveCaja).appendChild(el('div', { class: 'alerta-caja' }, [el('b', { text: 'Copiala ahora, no se vuelve a mostrar: ' }), el('code', { class: 'codigo', text: r.clave })]));
                }).catch(err);
              } }),
              datos.apiConfigurada ? el('button', { class: 'btn peligro', text: 'Desactivar API', onclick: function () { api('POST', '/crm/api/ajustes/api-clave', { quitar: true }).then(function () { aviso('API desactivada'); cargar(); }).catch(err); } }) : null
            ])
          ]))
        ]));
      } else {
        api('GET', '/crm/api/eventos').then(function (d) {
          cuerpo.appendChild(el('div', { class: 'tarjeta' }, [C.tabla(['Fecha', 'Quién', 'Qué', 'Contacto', 'Detalle'], d.eventos.map(function (e) {
            var det = e.detalle ? Object.keys(e.detalle).map(function (k) { var v = e.detalle[k]; return k + ': ' + (Array.isArray(v) ? v.join(', ') : v); }).join(' · ') : '';
            return [C.fechaHora(e.fecha), e.usuario || 'Sistema', NOMBRE_EVENTO[e.tipo] || e.tipo.replace(/_/g, ' '), e.numero ? C.mostrarNumero(e.numero) : '', el('span', { class: 'sub', text: det })];
          }), 'Todavía no hay cambios registrados.')]));
        }).catch(err);
      }
    }
    cargar();
  };
})();
