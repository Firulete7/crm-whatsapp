/* Ventas, embudo, leads y landings */
(function () {
  'use strict';
  var C = window.CRM, el = C.el, api = C.api, aviso = C.aviso;
  function err(e) { aviso(e.message, true); }
  function seccion(titulo, contenido, extra) {
    return el('section', { class: 'tarjeta seccion' }, [el('div', { class: 'seccion-cab' }, [el('h2', { text: titulo }), extra || null]), contenido]);
  }
  var ESTADOS = { por_verificar: 'Por verificar', confirmada: 'Confirmada', rechazada: 'Rechazada', reembolsada: 'Reembolsada' };
  var CLASE_ESTADO = { por_verificar: 'chip-aviso', confirmada: 'chip-ok', rechazada: 'chip-mal', reembolsada: 'chip-info' };
  function chipEstado(e) { return el('span', { class: 'chip ' + CLASE_ESTADO[e], text: ESTADOS[e] || e }); }

  /* ================= Ventas ================= */
  C.vistas.ventas = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var pestana = 'ventas';
    var filtro = '';
    var datos = null;
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Ventas', 'Registrá ventas con su comprobante, verificalas y seguí el embudo.', [
      el('button', { class: 'btn primario', text: '+ Nueva venta', onclick: function () { nuevaVenta(); } })
    ]));
    pagina.appendChild(C.pestanas([['ventas', 'Ventas'], ['embudo', 'Embudo'], ['resultados', 'Resultados']], pestana, function (p) { pestana = p; dibujar(); }));
    pagina.appendChild(cuerpo);

    function cargar() {
      if (pestana === 'embudo') return dibujar();
      return api('GET', '/crm/api/ventas' + (filtro ? '?estado=' + filtro : '')).then(function (d) { datos = d; dibujar(); }).catch(err);
    }
    function dibujar() {
      C.vaciar(cuerpo);
      if (pestana === 'embudo') return embudo();
      if (!datos) return;
      if (pestana === 'ventas') lista();
      else resultados();
    }

    function lista() {
      var filtros = el('div', { class: 'pestanas' }, [['', 'Todas']].concat(Object.keys(ESTADOS).map(function (k) { return [k, ESTADOS[k]]; })).map(function (o) {
        var n = o[0] ? datos.conteos[o[0]] : null;
        return el('button', { class: 'pestana' + (filtro === o[0] ? ' activa' : ''), onclick: function () { filtro = o[0]; cargar(); } }, [o[1], n !== null ? el('span', { class: 'n', text: String(n) }) : null]);
      }));
      cuerpo.appendChild(el('div', { class: 'tarjeta' }, [
        el('div', { class: 'barra-filtros' }, [filtros]),
        C.tabla(['Fecha', 'Cliente', 'Concepto', 'Monto', 'Estado', 'Origen', 'Cargó', ''], datos.ventas.map(function (v) {
          return [
            C.fechaHora(v.creado),
            el('a', { href: '#/bandeja?n=' + encodeURIComponent(v.numero), text: v.nombre || C.mostrarNumero(v.numero) }),
            v.concepto || '—', el('b', { text: C.pesos(v.monto) }), chipEstado(v.estado), v.origen || '—',
            el('span', { class: 'sub', text: v.creado_por + (v.verificado_por ? ' · verificó ' + v.verificado_por : '') }),
            el('div', { class: 'acciones' }, [
              v.comprobante ? el('a', { class: 'btn chico', href: '/crm/api/archivo?id=' + v.comprobante, target: '_blank', rel: 'noopener', text: 'Comprobante' }) : null,
              C.esAdmin() ? el('button', { class: 'btn chico', text: 'Verificar', onclick: function () { verificar(v); } }) : null
            ])
          ];
        }), 'No hay ventas ' + (filtro ? 'en este estado.' : 'cargadas todavía.'))
      ]));
    }

    function verificar(v) {
      var ganado = el('input', { type: 'checkbox', checked: true });
      function cambiar(estado, cerrar) {
        api('POST', '/crm/api/venta/estado?id=' + v.id, { estado: estado, marcarGanado: ganado.checked }).then(function () { cerrar(); aviso('Venta: ' + ESTADOS[estado]); cargar(); }).catch(err);
      }
      C.modal('Venta de ' + (v.nombre || C.mostrarNumero(v.numero)), el('div', {}, [
        el('div', { class: 'fila' }, ['Monto', el('b', { text: C.pesos(v.monto) })]),
        el('div', { class: 'fila' }, ['Concepto', el('span', { text: v.concepto || '—' })]),
        el('div', { class: 'fila' }, ['Estado actual', chipEstado(v.estado)]),
        v.notas ? el('p', { class: 'nota', text: v.notas }) : null,
        v.comprobante ? el('p', {}, [el('a', { href: '/crm/api/archivo?id=' + v.comprobante, target: '_blank', rel: 'noopener', text: 'Abrir comprobante ↗' })]) : el('p', { class: 'ayuda', text: 'Esta venta no tiene comprobante.' }),
        el('label', { class: 'casilla' }, [ganado, 'Al confirmar, pasar el contacto a "Ganado"'])
      ]), [
        { texto: 'Eliminar', clase: 'peligro', accion: function (cerrar) { cerrar(); C.confirmar('Eliminar venta', 'La venta se borra para siempre.', 'Eliminar', function () {
          api('POST', '/crm/api/venta/eliminar?id=' + v.id).then(function () { aviso('Venta eliminada'); cargar(); }).catch(err);
        }); } },
        { texto: 'Reembolsada', accion: function (c) { cambiar('reembolsada', c); } },
        { texto: 'Rechazar', accion: function (c) { cambiar('rechazada', c); } },
        { texto: 'Confirmar', clase: 'primario', accion: function (c) { cambiar('confirmada', c); } }
      ]);
    }

    function nuevaVenta(numeroInicial) {
      var contacto = el('input', { class: 'entrada', list: 'contactosVenta', placeholder: 'Nombre o teléfono', value: numeroInicial || '' });
      var dl = el('datalist', { id: 'contactosVenta' });
      api('GET', '/crm/api/contactos').then(function (d) {
        d.contactos.forEach(function (c) { dl.appendChild(el('option', { value: c.numero, text: (c.nombre || '') + ' · ' + C.mostrarNumero(c.numero) })); });
      }).catch(function () {});
      var monto = el('input', { class: 'entrada', type: 'number', min: '0', step: '0.01' });
      var concepto = el('input', { class: 'entrada', maxlength: '200', placeholder: 'Qué compró' });
      var notas = el('textarea', { class: 'entrada', maxlength: '1000' });
      var archivo = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,application/pdf' });
      C.modal('Nueva venta', el('div', {}, [
        C.campo('Contacto', contacto, 'Elegí de la lista o escribí un teléfono nuevo con código de país.'), dl,
        C.campo('Monto', monto), C.campo('Concepto', concepto),
        C.campo('Comprobante (imagen o PDF, hasta 5 MB)', archivo), C.campo('Notas', notas),
        el('p', { class: 'ayuda', text: 'La venta queda "Por verificar" hasta que un administrador la confirme.' })
      ]), [{ texto: 'Cancelar' }, { texto: 'Guardar venta', clase: 'primario', accion: function (cerrar) {
        var subir = archivo.files[0] ? C.subir(archivo.files[0], false) : Promise.resolve(null);
        subir.then(function (a) {
          return api('POST', '/crm/api/ventas', { numero: contacto.value.trim(), monto: monto.value, concepto: concepto.value, notas: notas.value, comprobante: a ? a.id : null });
        }).then(function () { cerrar(); aviso('Venta cargada'); filtro = ''; cargar(); }).catch(err);
      } }]);
    }

    function embudo() {
      var tablero = el('div', { class: 'kanban' });
      cuerpo.appendChild(el('p', { class: 'ayuda', text: 'Arrastrá cada contacto a la etapa en que está. Los cambios se guardan solos.' }));
      cuerpo.appendChild(tablero);
      api('GET', '/crm/api/contactos').then(function (d) {
        C.S.etapas.forEach(function (etapa) {
          var tarjetas = d.contactos.filter(function (c) { return c.etapa === etapa; });
          var col = el('div', { class: 'kanban-col', 'data-etapa': etapa }, [
            el('div', { class: 'kanban-cab' }, [C.chipEtapa(etapa), el('span', { class: 'n', text: String(tarjetas.length) })])
          ]);
          var lista = el('div', { class: 'kanban-lista' });
          tarjetas.slice(0, 200).forEach(function (c) {
            var t = el('div', { class: 'kanban-tarjeta', draggable: 'true' }, [
              el('b', { text: C.nombreDe(c) }),
              el('span', { class: 'sub', text: C.mostrarNumero(c.numero) }),
              c.etiquetas.length ? el('div', { class: 'grupo' }, c.etiquetas.slice(0, 3).map(function (x) { return el('span', { class: 'chip', text: x }); })) : null,
              el('div', { class: 'grupo' }, [
                el('a', { class: 'btn chico', href: '#/bandeja?n=' + encodeURIComponent(c.numero), text: 'Chat' }),
                el('button', { class: 'btn chico', text: '+ Venta', onclick: function () { nuevaVenta(c.numero); } })
              ])
            ]);
            t.addEventListener('dragstart', function (e) { e.dataTransfer.setData('text/plain', c.numero); t.classList.add('arrastrando'); });
            t.addEventListener('dragend', function () { t.classList.remove('arrastrando'); });
            lista.appendChild(t);
          });
          if (tarjetas.length > 200) lista.appendChild(el('div', { class: 'ayuda', text: '+' + (tarjetas.length - 200) + ' más (filtralos en Contactos)' }));
          col.appendChild(lista);
          col.addEventListener('dragover', function (e) { e.preventDefault(); col.classList.add('sobre'); });
          col.addEventListener('dragleave', function () { col.classList.remove('sobre'); });
          col.addEventListener('drop', function (e) {
            e.preventDefault(); col.classList.remove('sobre');
            var numero = e.dataTransfer.getData('text/plain');
            var c = d.contactos.filter(function (x) { return x.numero === numero; })[0];
            if (!c || c.etapa === etapa) return;
            C.guardarContacto(numero, { etapa: etapa }, 'Movido a ' + C.NOMBRE_ETAPA[etapa]).then(function () { C.vaciar(cuerpo); embudo(); });
          });
          tablero.appendChild(col);
        });
      }).catch(err);
    }

    function resultados() {
      var r = datos.resultados;
      cuerpo.appendChild(el('div', { class: 'dos-col' }, [
        seccion('Por mes', C.tabla(['Mes', 'Ventas', 'Ingresos', 'Reembolsos', 'Neto'], r.meses.map(function (m) {
          return [m.mes, m.ventas, C.pesos(m.ingresos), C.pesos(m.reembolsos), el('b', { text: C.pesos(m.ingresos - m.reembolsos) })];
        }), 'Sin ventas confirmadas todavía.')),
        seccion('Por origen', C.tabla(['Origen', 'Ventas', 'Ingresos'], r.porOrigen.map(function (o) { return [o.origen, o.ventas, C.pesos(o.ingresos)]; }), 'Sin datos.'))
      ]));
      cuerpo.appendChild(seccion('Por vendedor', C.tabla(['Vendedor', 'Ventas', 'Ingresos'], r.porVendedor.map(function (v) { return [v.vendedor, v.ventas, C.pesos(v.ingresos)]; }), 'Sin datos.')));
    }
    cargar();
  };

  /* ================= Leads ================= */
  C.vistas.leads = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var pestana = 'leads';
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Leads', 'Personas que dejaron sus datos en tus landings y de dónde vienen.', [
      el('a', { class: 'btn', href: '#/landings', text: 'Ir a landings' })
    ]));
    pagina.appendChild(C.pestanas([['leads', 'Leads de landings'], ['meta', 'Meta (Lead Ads y Pixel)']], pestana, function (p) { pestana = p; dibujar(); }));
    pagina.appendChild(cuerpo);
    function dibujar() {
      C.vaciar(cuerpo);
      if (pestana === 'meta') {
        cuerpo.appendChild(seccion('Conectar con Meta', el('div', { class: 'texto-doc' }, [
          el('p', { text: 'Pixel y Conversions API: en cada landing, pestaña "Meta (Pixel y token)", cargás el Pixel ID y el token. El CRM avisa a Meta cuando alguien deja sus datos o escribe desde el anuncio (Lead) y cuando confirmás una venta (Purchase).' }),
          el('p', { text: 'Formularios de Lead Ads (Facebook/Instagram): necesitan que el CRM esté en un servidor con dirección pública (https), porque Meta tiene que poder avisarle cada lead nuevo. Cuando lo pasemos a producción se conecta acá.' }),
          el('p', { text: 'Mientras tanto, podés conectar cualquier formulario externo (Zapier, Make, tu web) con la API del CRM: Configuración → API.' })
        ])));
        return;
      }
      var selector = el('select', { class: 'entrada' }, [el('option', { value: '', text: 'Todas las landings' })]);
      var tabla = el('div');
      var resumen = el('div', { class: 'grilla-datos' });
      cuerpo.appendChild(resumen);
      cuerpo.appendChild(el('div', { class: 'tarjeta' }, [el('div', { class: 'barra-filtros' }, [selector]), tabla]));
      api('GET', '/crm/api/landings').then(function (d) {
        d.landings.forEach(function (l) {
          selector.appendChild(el('option', { value: String(l.id), text: l.nombre }));
          resumen.appendChild(el('div', { class: 'tarjeta dato' }, [
            el('div', { class: 't', text: l.nombre }), el('div', { class: 'v', text: String(l.registros) }),
            el('div', { class: 's', text: l.visitas + ' visitas · ' + (l.visitas ? (l.registros * 100 / l.visitas).toFixed(1) : '0') + '% conversión · ' + l.compradores + ' compraron (' + C.pesos(l.valor) + ')' })
          ]));
        });
      }).catch(err);
      function cargar() {
        api('GET', '/crm/api/leads' + (selector.value ? '?landing=' + selector.value : '')).then(function (d) {
          C.vaciar(tabla).appendChild(C.tabla(['Fecha', 'Nombre', 'Teléfono', 'Email', 'Landing', 'Etapa', 'Acepta mensajes', ''], d.leads.map(function (l) {
            return [C.fechaHora(l.creado), l.nombre || '—', C.mostrarNumero(l.numero), l.email || '—', l.landing, C.chipEtapa(l.etapa), l.optIn ? 'Sí' : 'No',
              el('a', { class: 'btn chico', href: '#/bandeja?n=' + encodeURIComponent(l.numero), text: 'Chat' })];
          }), 'Todavía no llegaron leads. Publicá una landing con formulario.'));
        }).catch(err);
      }
      selector.addEventListener('change', cargar);
      cargar();
    }
    dibujar();
  };

})();
