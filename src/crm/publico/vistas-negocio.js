/* Dashboard, cierre de caja, documentos, info del equipo y ranking */
(function () {
  'use strict';
  var C = window.CRM, el = C.el, api = C.api, aviso = C.aviso;

  function err(e) { aviso(e.message, true); }
  function minutos(seg) {
    if (seg === null || seg === undefined) return '—';
    if (seg < 60) return Math.round(seg) + ' s';
    if (seg < 3600) return Math.round(seg / 60) + ' min';
    return (seg / 3600).toFixed(1) + ' h';
  }
  function entradaFecha(d) {
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function input(attrs) { return el('input', Object.assign({ class: 'entrada' }, attrs)); }
  function select(opciones, valor) {
    var s = el('select', { class: 'entrada' }, opciones.map(function (o) {
      return Array.isArray(o) ? el('option', { value: o[0], text: o[1] }) : el('option', { value: o, text: o });
    }));
    if (valor !== undefined) s.value = valor;
    return s;
  }
  function tarjetaDato(titulo, valor, sub, clase) {
    return el('div', { class: 'tarjeta dato ' + (clase || '') }, [
      el('div', { class: 't', text: titulo }), el('div', { class: 'v', text: String(valor) }), sub ? el('div', { class: 's', text: sub }) : null
    ]);
  }
  function seccion(titulo, contenido, extra) {
    return el('section', { class: 'tarjeta seccion' }, [
      el('div', { class: 'seccion-cab' }, [el('h2', { text: titulo }), extra || null]), contenido
    ]);
  }

  /* ================= Dashboard ================= */
  C.vistas.dashboard = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    cont.appendChild(pagina);
    function cargar() {
      api('GET', '/crm/api/dashboard').then(function (d) {
        C.vaciar(pagina);
        var t = d.tarjetas;
        pagina.appendChild(C.cabecera('Dashboard', 'Resumen de los últimos 30 días.', [
          el('a', { class: 'btn', href: '#/bandeja', text: 'Ir a la bandeja' })
        ]));
        pagina.appendChild(el('div', { class: 'grilla-datos' }, [
          tarjetaDato('Contactos', t.contactos, t.optIn + ' aceptan mensajes (' + (t.contactos ? Math.round(t.optIn * 100 / t.contactos) : 0) + '%)'),
          tarjetaDato('Leads de landings', t.leads, 'nuevos en 30 días'),
          tarjetaDato('Sin leer', t.sinLeer, 'conversaciones', t.sinLeer ? 'alerta' : ''),
          tarjetaDato('Mensajes', t.entrantes + t.salientes, t.entrantes + ' recibidos · ' + t.salientes + ' enviados'),
          tarjetaDato('Ventas confirmadas', t.ventas30, C.pesos(t.ingresos30)),
          tarjetaDato('Ventas por verificar', t.porVerificar, 'esperando revisión', t.porVerificar ? 'alerta' : ''),
          tarjetaDato('Difusiones', t.difusiones30, 'creadas en 30 días')
        ]));

        var max = Math.max(1, Math.max.apply(null, d.dias.map(function (x) { return x.entrantes + x.salientes; })));
        var barras = el('div', { class: 'barras' }, d.dias.map(function (x) {
          var total = x.entrantes + x.salientes;
          return el('div', { class: 'barra-dia', title: x.fecha + ': ' + x.entrantes + ' recibidos, ' + x.salientes + ' enviados' }, [
            el('div', { class: 'pila', style: 'height:' + Math.round(total * 100 / max) + '%' }, [
              el('div', { class: 'sal', style: 'flex:' + x.salientes }), el('div', { class: 'ent', style: 'flex:' + x.entrantes })
            ]),
            el('span', { text: x.fecha.slice(8) + '/' + x.fecha.slice(5, 7) })
          ]);
        }));
        var leyenda = el('div', { class: 'leyenda' }, [el('span', { class: 'ent' }), 'Recibidos', el('span', { class: 'sal' }), 'Enviados']);

        var totalPipe = d.pipeline.reduce(function (a, x) { return a + x.cantidad; }, 0) || 1;
        var pipeline = el('div', { class: 'embudo-mini' }, d.pipeline.map(function (x) {
          return el('a', { class: 'fila-embudo', href: '#/contactos' }, [
            C.chipEtapa(x.etapa),
            el('div', { class: 'barra-h' }, [el('div', { style: 'width:' + Math.round(x.cantidad * 100 / totalPipe) + '%' })]),
            el('b', { text: String(x.cantidad) })
          ]);
        }));
        var estados = el('div', { class: 'grupo' }, [
          el('span', { class: 'chip', text: 'Abiertas: ' + d.estados.abierta }),
          el('span', { class: 'chip', text: 'Pendientes: ' + d.estados.pendiente }),
          el('span', { class: 'chip', text: 'Cerradas: ' + d.estados.cerrada })
        ]);

        pagina.appendChild(el('div', { class: 'dos-col' }, [
          seccion('Mensajes por día (14 días)', el('div', {}, [barras, leyenda])),
          seccion('Embudo de ventas', el('div', {}, [pipeline, el('div', { class: 'sep' }), estados]))
        ]));

        pagina.appendChild(seccion('Rendimiento del equipo (30 días)', C.tabla(
          ['Persona', 'Chats atendidos', 'Mensajes', 'Cerradas', 'Resp. más rápida', 'Resp. promedio', 'Resp. más lenta'],
          d.agentes.map(function (a) {
            return [el('span', {}, [a.nombre, ' ', el('span', { class: 'chip', text: a.rol === 'admin' ? 'Admin' : 'Agente' })]), a.chats, a.mensajes, a.cerrados, minutos(a.respMin), minutos(a.respProm), minutos(a.respMax)];
          }),
          'Todavía no hay mensajes enviados por el equipo.'
        ), el('span', { class: 'ayuda', text: 'Tiempo desde que el cliente escribe hasta que alguien del equipo responde.' })));

        pagina.appendChild(seccion('Últimas difusiones', C.tabla(
          ['Nombre', 'Estado', 'Enviados', 'Creada'],
          d.difusiones.map(function (x) { return [x.nombre, x.estado, x.enviados + ' / ' + x.total, C.fecha(x.creado)]; }),
          'Todavía no hay difusiones.'
        ), el('a', { class: 'btn chico', href: '#/difusiones', text: 'Ver difusiones' })));
      }).catch(err);
    }
    cargar();
    C.cadaTanto(cargar, 60000);
  };

  /* ================= Cierre de caja ================= */
  C.vistas.caja = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var datos = null;
    var pestana = 'cierre';
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Cierre de caja', 'Registrá el cierre de cada turno y controlá las diferencias.', [
      C.esAdmin() ? el('button', { class: 'btn', text: 'Ajustes de caja', onclick: function () { modalAjustes(); } }) : null
    ]));
    pagina.appendChild(C.pestanas([['cierre', 'Nuevo cierre'], ['historial', 'Historial'], ['estadisticas', 'Estadísticas mensuales']], pestana, function (p) { pestana = p; dibujar(); }));
    pagina.appendChild(cuerpo);

    function cargar() { return api('GET', '/crm/api/caja').then(function (d) { datos = d; dibujar(); }).catch(err); }
    function dibujar() {
      C.vaciar(cuerpo);
      if (!datos) return;
      if (pestana === 'cierre') formulario();
      else if (pestana === 'historial') historial();
      else estadisticas();
    }

    function formulario() {
      var ahora = new Date();
      var hace8 = new Date(ahora.getTime() - 8 * 3600 * 1000);
      var turno = select(datos.turnos.map(function (t) { return [t, t.charAt(0).toUpperCase() + t.slice(1)]; }), ahora.getHours() < 14 ? 'mañana' : ahora.getHours() < 21 ? 'tarde' : 'noche');
      var inicio = input({ type: 'datetime-local', value: entradaFecha(hace8) });
      var fin = input({ type: 'datetime-local', value: entradaFecha(ahora) });
      var cajero = select(datos.usuarios.map(function (u) { return [String(u.id), u.nombre]; }), String(C.S.usuario.id));
      var ingreso = input({ type: 'number', step: '0.01', min: '0', value: '0' });
      var saldos = datos.ajustes.saldos.map(function () { return input({ type: 'number', step: '0.01', min: '0', value: '0' }); });
      var real = input({ type: 'number', step: '0.01', placeholder: 'Lo que contaste al cerrar' });
      var notas = el('textarea', { class: 'entrada', maxlength: '1000', placeholder: 'Observaciones del turno (opcional)' });
      var gastos = el('div', { class: 'lista-filas' });
      var propinas = el('div', { class: 'lista-filas' });
      var resumen = el('div', { class: 'resumen-caja' });

      function filaGasto() {
        var f = el('div', { class: 'fila-dinamica' }, [
          select(datos.ajustes.tiposGasto.length ? datos.ajustes.tiposGasto : ['Otros']),
          input({ placeholder: 'Descripción', maxlength: '200' }),
          input({ type: 'number', step: '0.01', min: '0', placeholder: 'Monto' }),
          el('button', { class: 'btn fantasma chico', text: '✕', 'aria-label': 'Quitar gasto', onclick: function () { f.remove(); calcular(); } })
        ]);
        gastos.appendChild(f);
      }
      function filaPropina() {
        var f = el('div', { class: 'fila-dinamica' }, [
          select(datos.usuarios.map(function (u) { return u.nombre; })),
          input({ type: 'number', step: '0.01', min: '0', placeholder: 'Monto' }),
          el('button', { class: 'btn fantasma chico', text: '✕', 'aria-label': 'Quitar propina', onclick: function () { f.remove(); calcular(); } })
        ]);
        propinas.appendChild(f);
      }
      function n(v) { var x = parseFloat(v); return isNaN(x) ? 0 : x; }
      function calcular() {
        var sub = n(ingreso.value) + saldos.reduce(function (a, s) { return a + n(s.value); }, 0);
        var g = Array.prototype.reduce.call(gastos.children, function (a, f) { return a + n(f.querySelectorAll('input')[1].value); }, 0);
        var p = Array.prototype.reduce.call(propinas.children, function (a, f) { return a + n(f.querySelector('input').value); }, 0);
        var esperado = sub - g;
        var dif = real.value === '' ? null : n(real.value) - esperado;
        C.vaciar(resumen).appendChild(el('div', {}, [
          el('div', { class: 'fila' }, ['Subtotal (ingreso + saldos)', el('b', { text: C.pesos(sub) })]),
          el('div', { class: 'fila' }, ['Gastos', el('b', { text: '− ' + C.pesos(g) })]),
          el('div', { class: 'fila total' }, ['Esperado', el('b', { text: C.pesos(esperado) })]),
          el('div', { class: 'fila' }, ['Real contado', el('b', { text: real.value === '' ? '—' : C.pesos(n(real.value)) })]),
          el('div', { class: 'fila total ' + (dif === null ? '' : Math.abs(dif) < 0.01 ? 'ok' : dif < 0 ? 'mal' : 'aviso-txt') }, ['Diferencia', el('b', { text: dif === null ? '—' : (dif > 0 ? '+ ' : '') + C.pesos(dif) })]),
          el('div', { class: 'fila sub' }, ['Propinas (informativo)', el('span', { text: C.pesos(p) })])
        ]));
      }
      cuerpo.addEventListener('input', calcular);

      var boton = el('button', { class: 'btn primario', text: 'Guardar cierre', onclick: function () {
        boton.disabled = true;
        api('POST', '/crm/api/caja', {
          turno: turno.value, inicio: new Date(inicio.value).toISOString(), fin: new Date(fin.value).toISOString(),
          cajeroId: cajero.value, ingreso: n(ingreso.value), real: real.value === '' ? '' : n(real.value), notas: notas.value,
          saldos: saldos.map(function (s) { return n(s.value); }),
          gastos: Array.prototype.map.call(gastos.children, function (f) { var i = f.querySelectorAll('input'); return { tipo: f.querySelector('select').value, descripcion: i[0].value, monto: n(i[1].value) }; }),
          propinas: Array.prototype.map.call(propinas.children, function (f) { return { usuario: f.querySelector('select').value, monto: n(f.querySelector('input').value) }; })
        }).then(function (r) {
          aviso('Cierre guardado. Diferencia: ' + C.pesos(r.diferencia));
          pestana = 'historial';
          cargar().then(function () { var b = pagina.querySelectorAll('.pestanas-pagina .pestana'); b[0].classList.remove('activa'); b[1].classList.add('activa'); });
        }).catch(function (e) { boton.disabled = false; err(e); });
      } });

      cuerpo.appendChild(el('div', { class: 'dos-col caja-form' }, [
        el('div', {}, [
          seccion('Turno', el('div', { class: 'grilla-campos' }, [
            C.campo('Turno', turno), C.campo('Cajero', cajero), C.campo('Inicio', inicio), C.campo('Fin', fin)
          ])),
          seccion('Ingresos', el('div', { class: 'grilla-campos' }, [C.campo('Ingreso del turno', ingreso)].concat(
            datos.ajustes.saldos.map(function (nombre, i) { return C.campo('Saldo: ' + nombre, saldos[i]); })
          ))),
          seccion('Gastos', el('div', {}, [gastos, el('button', { class: 'btn chico', text: '+ Agregar gasto', onclick: function () { filaGasto(); } })])),
          seccion('Propinas', el('div', {}, [propinas, el('button', { class: 'btn chico', text: '+ Agregar propina', onclick: function () { filaPropina(); } })]))
        ]),
        el('div', {}, [
          seccion('Cierre', el('div', {}, [C.campo('Real final (lo que hay en caja)', real), resumen, C.campo('Notas', notas), boton]))
        ])
      ]));
      calcular();
    }

    function historial() {
      cuerpo.appendChild(el('div', { class: 'tarjeta' }, [C.tabla(
        ['Fecha', 'Turno', 'Cajero', 'Esperado', 'Real', 'Diferencia', ''],
        datos.cierres.map(function (c) {
          return [
            C.fechaHora(c.inicio) + ' → ' + C.fechaHora(c.fin).slice(-5), c.turno, c.cajero, C.pesos(c.esperado), C.pesos(c.real),
            el('b', { class: Math.abs(c.diferencia) < 0.01 ? 'txt-ok' : c.diferencia < 0 ? 'txt-mal' : 'txt-aviso', text: (c.diferencia > 0 ? '+ ' : '') + C.pesos(c.diferencia) }),
            el('div', { class: 'acciones' }, [
              el('button', { class: 'btn chico', text: 'Ver', onclick: function () { verCierre(c); } }),
              C.esAdmin() ? el('button', { class: 'btn chico peligro', text: 'Eliminar', onclick: function () {
                C.confirmar('Eliminar cierre', 'Se borra el cierre del ' + C.fechaHora(c.inicio) + '. No se puede deshacer.', 'Eliminar', function () {
                  api('POST', '/crm/api/caja/eliminar?id=' + c.id).then(function () { aviso('Cierre eliminado'); cargar(); }).catch(err);
                });
              } }) : null
            ])
          ];
        }),
        'Todavía no hay cierres registrados.'
      )]));
    }
    function verCierre(c) {
      var lista = function (titulo, items) {
        return items.length ? el('div', { class: 'bloque-ver' }, [el('b', { text: titulo })].concat(items.map(function (x) { return el('div', { class: 'fila' }, [x[0], el('span', { text: x[1] })]); }))) : null;
      };
      C.modal('Cierre del ' + C.fechaHora(c.inicio), el('div', {}, [
        el('div', { class: 'fila' }, ['Turno', el('b', { text: c.turno + ' · ' + c.cajero })]),
        el('div', { class: 'fila' }, ['Horario', el('span', { text: C.fechaHora(c.inicio) + ' → ' + C.fechaHora(c.fin) })]),
        el('div', { class: 'fila' }, ['Ingreso', el('span', { text: C.pesos(c.ingreso) })]),
        lista('Saldos', c.saldos.map(function (s) { return [s.nombre, C.pesos(s.monto)]; })),
        lista('Gastos', c.gastos.map(function (g) { return [g.tipo + (g.descripcion ? ' · ' + g.descripcion : ''), C.pesos(g.monto)]; })),
        lista('Propinas', c.propinas.map(function (p) { return [p.usuario, C.pesos(p.monto)]; })),
        el('div', { class: 'sep' }),
        el('div', { class: 'fila' }, ['Esperado', el('b', { text: C.pesos(c.esperado) })]),
        el('div', { class: 'fila' }, ['Real', el('b', { text: C.pesos(c.real) })]),
        el('div', { class: 'fila' }, ['Diferencia', el('b', { text: C.pesos(c.diferencia) })]),
        c.notas ? el('p', { class: 'nota', text: c.notas }) : null,
        el('div', { class: 'ayuda', text: 'Cargado por ' + c.creado_por + ' el ' + C.fechaHora(c.creado) })
      ]), [{ texto: 'Cerrar' }]);
    }
    function estadisticas() {
      cuerpo.appendChild(el('div', { class: 'tarjeta' }, [C.tabla(
        ['Mes', 'Cierres', 'Ingresos', 'Gastos', 'Propinas', 'Esperado', 'Real', 'Diferencia', 'Gastos por tipo'],
        datos.estadisticas.map(function (m) {
          return [m.mes, m.cierres, C.pesos(m.ingresos), C.pesos(m.gastos), C.pesos(m.propinas), C.pesos(m.esperado), C.pesos(m.real),
            el('b', { class: m.diferencia < 0 ? 'txt-mal' : '', text: C.pesos(m.diferencia) }),
            Object.keys(m.gastosPorTipo).map(function (k) { return k + ': ' + C.pesos(m.gastosPorTipo[k]); }).join(' · ') || '—'];
        }),
        'Cuando cargues cierres vas a ver acá el resumen de cada mes.'
      )]));
    }
    function modalAjustes() {
      var saldos = el('textarea', { class: 'entrada', value: datos.ajustes.saldos.join('\n') });
      var tipos = el('textarea', { class: 'entrada', value: datos.ajustes.tiposGasto.join('\n') });
      C.modal('Ajustes de caja', el('div', {}, [
        C.campo('Saldos (uno por línea)', saldos, 'Ej.: Efectivo, Mercado Pago, Banco. Hasta 6.'),
        C.campo('Tipos de gasto (uno por línea)', tipos)
      ]), [{ texto: 'Cancelar' }, { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
        var partir = function (t) { return t.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean); };
        api('POST', '/crm/api/caja/ajustes', { saldos: partir(saldos), tiposGasto: partir(tipos) }).then(function () { cerrar(); aviso('Ajustes guardados'); cargar(); }).catch(err);
      } }]);
    }
    cargar();
  };

  /* ================= Documentos ================= */
  C.vistas.documentos = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var buscar = el('input', { class: 'entrada buscar', type: 'search', placeholder: 'Buscar en documentos…' });
    var lista = el('div', { class: 'grilla-docs' });
    var docs = [];
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Documentos', 'Procedimientos, guiones de venta, políticas y todo lo que el equipo necesita tener a mano.', [
      el('button', { class: 'btn primario', text: '+ Nuevo documento', onclick: function () { editar(null); } })
    ]));
    pagina.appendChild(el('div', { class: 'barra-filtros tarjeta mb' }, [buscar]));
    pagina.appendChild(lista);
    buscar.addEventListener('input', dibujar);

    function cargar() { api('GET', '/crm/api/documentos').then(function (d) { docs = d.documentos; dibujar(); }).catch(err); }
    function dibujar() {
      C.vaciar(lista);
      var q = buscar.value.trim().toLowerCase();
      var filtrados = docs.filter(function (d) { return !q || (d.titulo + ' ' + d.categoria + ' ' + d.contenido).toLowerCase().indexOf(q) !== -1; });
      if (!filtrados.length) { lista.appendChild(el('div', { class: 'vacio tarjeta', text: docs.length ? 'Ningún documento coincide.' : 'Todavía no hay documentos. Creá el primero.' })); return; }
      filtrados.forEach(function (d) {
        lista.appendChild(el('button', { class: 'tarjeta doc', onclick: function () { ver(d); } }, [
          d.categoria ? el('span', { class: 'chip', text: d.categoria }) : null,
          el('b', { text: d.titulo }),
          el('p', { text: d.contenido.slice(0, 160) + (d.contenido.length > 160 ? '…' : '') }),
          el('span', { class: 'ayuda', text: 'Editado por ' + d.autor + ' · ' + C.fecha(d.actualizado) })
        ]));
      });
    }
    function ver(d) {
      var cerrar = C.modal(d.titulo, el('div', {}, [
        d.categoria ? el('span', { class: 'chip', text: d.categoria }) : null,
        el('div', { class: 'texto-doc', text: d.contenido || '(sin contenido)' }),
        el('div', { class: 'ayuda', text: 'Última edición: ' + d.autor + ', ' + C.fechaHora(d.actualizado) })
      ]), [
        C.esAdmin() ? { texto: 'Eliminar', clase: 'peligro', accion: function (c) { c(); C.confirmar('Eliminar documento', '"' + d.titulo + '" se borra para siempre.', 'Eliminar', function () {
          api('POST', '/crm/api/documentos/eliminar?id=' + d.id).then(function () { aviso('Documento eliminado'); cargar(); }).catch(err);
        }); } } : null,
        { texto: 'Copiar texto', accion: function () { navigator.clipboard.writeText(d.contenido).then(function () { aviso('Copiado'); }); } },
        { texto: 'Editar', clase: 'primario', accion: function (c) { c(); editar(d); } }
      ].filter(Boolean));
      return cerrar;
    }
    function editar(d) {
      var titulo = el('input', { class: 'entrada', maxlength: '100', value: d ? d.titulo : '' });
      var categorias = Array.from(new Set(docs.map(function (x) { return x.categoria; }).filter(Boolean)));
      var categoria = el('input', { class: 'entrada', maxlength: '40', list: 'categoriasDocs', value: d ? d.categoria : '', placeholder: 'Ej.: Ventas, Procedimientos' });
      var dl = el('datalist', { id: 'categoriasDocs' }, categorias.map(function (c) { return el('option', { value: c }); }));
      var contenido = el('textarea', { class: 'entrada alto', maxlength: '20000', value: d ? d.contenido : '' });
      C.modal(d ? 'Editar documento' : 'Nuevo documento', el('div', {}, [C.campo('Título', titulo), C.campo('Categoría', categoria), dl, C.campo('Contenido', contenido)]), [
        { texto: 'Cancelar' },
        { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
          api('POST', '/crm/api/documentos', { id: d ? d.id : undefined, titulo: titulo.value, categoria: categoria.value, contenido: contenido.value })
            .then(function () { cerrar(); aviso('Documento guardado'); cargar(); }).catch(err);
        } }
      ]);
    }
    cargar();
  };

  /* ================= + Info del equipo ================= */
  C.vistas.info = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var cuerpo = el('div');
    var tablas = [];
    var editando = false;
    cont.appendChild(pagina);
    var botonEditar = C.esAdmin() ? el('button', { class: 'btn', text: 'Editar tablas', onclick: function () { editando = !editando; dibujar(); } }) : null;
    pagina.appendChild(C.cabecera('Info del equipo', 'Datos útiles para el día a día: alias, horarios y lo que necesites.', [botonEditar]));
    pagina.appendChild(cuerpo);

    function cargar() { api('GET', '/crm/api/info').then(function (d) { tablas = d.tablas; editando = false; dibujar(); }).catch(err); }
    function dibujar() {
      C.vaciar(cuerpo);
      if (botonEditar) botonEditar.textContent = editando ? 'Cancelar edición' : 'Editar tablas';
      if (!editando) {
        if (!tablas.length) cuerpo.appendChild(el('div', { class: 'vacio tarjeta', text: 'No hay tablas.' }));
        tablas.forEach(function (t) {
          cuerpo.appendChild(seccion(t.nombre, C.tabla(t.columnas, t.filas, 'Sin datos cargados.'), t.soloAdmin ? el('span', { class: 'chip', text: 'Solo admin' }) : null));
        });
        return;
      }
      tablas.forEach(function (t, ti) {
        var nombre = el('input', { class: 'entrada titulo-tabla', value: t.nombre, maxlength: '40', oninput: function () { t.nombre = nombre.value; } });
        var cab = el('tr', {}, t.columnas.map(function (c, ci) {
          var i = el('input', { class: 'entrada', value: c, maxlength: '40', oninput: function () { t.columnas[ci] = i.value; } });
          return el('th', {}, [i, t.columnas.length > 1 ? el('button', { class: 'btn fantasma chico', text: '✕', title: 'Quitar columna', onclick: function () {
            t.columnas.splice(ci, 1); t.filas.forEach(function (f) { f.splice(ci, 1); }); dibujar();
          } }) : null]);
        }).concat([el('th', {}, [el('button', { class: 'btn chico', text: '+ Columna', onclick: function () { t.columnas.push('Nueva'); t.filas.forEach(function (f) { f.push(''); }); dibujar(); } })])]));
        var cuerpoT = el('tbody', {}, t.filas.map(function (f, fi) {
          return el('tr', {}, t.columnas.map(function (_, ci) {
            var i = el('input', { class: 'entrada', value: f[ci] || '', maxlength: '300', oninput: function () { f[ci] = i.value; } });
            return el('td', {}, [i]);
          }).concat([el('td', {}, [el('button', { class: 'btn fantasma chico', text: '✕', title: 'Quitar fila', onclick: function () { t.filas.splice(fi, 1); dibujar(); } })])]));
        }));
        var soloAdmin = el('input', { type: 'checkbox', checked: t.soloAdmin, onchange: function () { t.soloAdmin = soloAdmin.checked; } });
        cuerpo.appendChild(el('section', { class: 'tarjeta seccion' }, [
          el('div', { class: 'seccion-cab' }, [nombre, el('div', { class: 'grupo' }, [
            el('label', { class: 'casilla' }, [soloAdmin, 'Solo administradores']),
            el('button', { class: 'btn chico peligro', text: 'Eliminar tabla', onclick: function () { tablas.splice(ti, 1); dibujar(); } })
          ])]),
          el('div', { class: 'scroll-x' }, [el('table', { class: 'tabla editable' }, [el('thead', {}, [cab]), cuerpoT])]),
          el('button', { class: 'btn chico', text: '+ Fila', onclick: function () { t.filas.push(t.columnas.map(function () { return ''; })); dibujar(); } })
        ]));
      });
      cuerpo.appendChild(el('div', { class: 'grupo' }, [
        el('button', { class: 'btn', text: '+ Nueva tabla', onclick: function () { tablas.push({ nombre: 'Nueva tabla', columnas: ['Columna 1', 'Columna 2'], filas: [], soloAdmin: false }); dibujar(); } }),
        el('button', { class: 'btn primario', text: 'Guardar cambios', onclick: function () {
          api('POST', '/crm/api/info', { tablas: tablas }).then(function () { aviso('Tablas guardadas'); cargar(); }).catch(err);
        } })
      ]));
    }
    cargar();
  };

  /* ================= Ranking ================= */
  C.vistas.ranking = function (cont) {
    var pagina = el('div', { class: 'pagina' });
    var hoy = new Date();
    var mes = el('input', { class: 'entrada', type: 'month', value: hoy.getFullYear() + '-' + String(hoy.getMonth() + 1).padStart(2, '0') });
    var cuerpo = el('div');
    cont.appendChild(pagina);
    pagina.appendChild(C.cabecera('Ranking del equipo', 'Puntos del mes por atención, cierres y ventas.', [mes]));
    pagina.appendChild(cuerpo);
    mes.addEventListener('change', cargar);

    function cargar() {
      api('GET', '/crm/api/ranking?mes=' + encodeURIComponent(mes.value)).then(function (d) {
        C.vaciar(cuerpo);
        var premio = el('div', { class: 'premio tarjeta' }, [
          el('div', {}, [el('div', { class: 't', text: 'Premio del mes' }), el('div', { class: 'v', text: d.premio || 'Sin premio definido' }), d.meta ? el('div', { class: 's', text: 'Meta: ' + d.meta + ' puntos' }) : null]),
          C.esAdmin() ? el('button', { class: 'btn chico', text: 'Editar premio', onclick: function () { editarPremio(d); } }) : null
        ]);
        cuerpo.appendChild(premio);
        var medallas = ['🥇', '🥈', '🥉'];
        cuerpo.appendChild(el('div', { class: 'dos-col' }, [
          seccion('Tabla de posiciones', C.tabla(['#', 'Persona', 'Puntos', 'Días con puntos', d.meta ? 'Meta' : ''],
            d.filas.map(function (f, i) {
              return [medallas[i] && f.total ? medallas[i] : String(i + 1), f.nombre, el('b', { text: String(f.total) }), Object.keys(f.dias).length,
                d.meta ? el('div', { class: 'barra-h' }, [el('div', { style: 'width:' + Math.min(100, Math.round(f.total * 100 / d.meta)) + '%' })]) : ''];
            }), 'No hay personas en el equipo.')),
          seccion('Misiones de hoy (+' + d.puntos.mision + ' c/u)', el('div', { class: 'misiones' }, d.misionesHoy.map(function (m) {
            var valores = [m.chats, m.cerradas, m.rapido];
            return el('div', { class: 'mision' }, [el('b', { text: m.nombre })].concat(d.misiones.map(function (mi, i) {
              var ok = valores[i] >= mi.meta;
              return el('div', { class: 'fila ' + (ok ? 'txt-ok' : '') }, [mi.texto, el('span', { text: (ok ? '✓ ' : '') + Math.min(valores[i], mi.meta) + '/' + mi.meta })]);
            })));
          })))
        ]));
        cuerpo.appendChild(el('div', { class: 'ayuda', text: 'Puntos: +' + d.puntos.respuesta + ' por cada chat atendido en el día, +' + d.puntos.cerrada + ' por conversación cerrada, +' + d.puntos.ganado + ' por contacto pasado a Ganado, +' + d.puntos.venta + ' por venta confirmada y +' + d.puntos.mision + ' por cada misión diaria cumplida.' }));
      }).catch(err);
    }
    function editarPremio(d) {
      var premio = el('input', { class: 'entrada', maxlength: '200', value: d.premio });
      var meta = el('input', { class: 'entrada', type: 'number', min: '0', value: String(d.meta || '') });
      C.modal('Premio de ' + d.mes, el('div', {}, [C.campo('Premio', premio, 'Ej.: Cena para dos, bono de $20.000'), C.campo('Meta de puntos (opcional)', meta)]), [
        { texto: 'Cancelar' },
        { texto: 'Guardar', clase: 'primario', accion: function (cerrar) {
          api('POST', '/crm/api/ranking', { mes: d.mes, premio: premio.value, meta: meta.value }).then(function () { cerrar(); aviso('Premio guardado'); cargar(); }).catch(err);
        } }
      ]);
    }
    cargar();
  };
})();
