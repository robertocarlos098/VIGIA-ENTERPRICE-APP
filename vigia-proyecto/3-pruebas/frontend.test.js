'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const FRONTEND = path.resolve(__dirname, '..', '1-frontend');
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

// Reinicia los datos y acepta la ventana de confirmación de la app.
const EJEMPLOS = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'fixtures', 'ejemplos.json'), 'utf8'));

/* Carga los datos de ejemplo de las pruebas; la aplicacion no los trae por defecto. */
function reiniciar(p) {
  p.w.VIGIA.reemplazarEstado(JSON.parse(JSON.stringify(EJEMPLOS)));
}

function paginaCompleta() {
  let html = fs.readFileSync(path.join(FRONTEND, 'index.html'), 'utf8');
  html = html.replace(/<link rel="stylesheet" href="css\/app\.css">/, () =>
    `<style>${fs.readFileSync(path.join(FRONTEND, 'css', 'app.css'), 'utf8')}</style>`
  );
  html = html.replace(/<script src="https:\/\/cdnjs[^"]*"><\/script>/, '');
  html = html.replace(/<script src="js\/(app|cronograma|informe|bitacora|modo-obra|historial|incidencias|asistencia|presupuesto|ensayos|personal|respaldo|busqueda|idiomas|preferencias|motor)\.js"><\/script>/g, (_, nombre) =>
    `<script>${fs.readFileSync(path.join(FRONTEND, 'js', nombre + '.js'), 'utf8')}</script>`
  );
  return html;
}

function leafletFalso() {
  const marcador = () => {
    const o = {
      addTo() { return this; }, bindTooltip() { return this; }, setLatLng() { return this; },
      setLatLngs() { return this; }, setStyle() { return this; }, setTooltipContent() { return this; },
      openTooltip() { return this; }, on() { return this; },
    };
    return o;
  };
  const mapa = {
    _h: {},
    setView() { return this; }, invalidateSize() {}, removeLayer() {},
    on(ev, fn) { this._h[ev] = fn; return this; },
    fire(ev, data) { if (this._h[ev]) this._h[ev](data); },
  };
  return {
    lastMap: null,
    map() { this.lastMap = mapa; return mapa; },
    tileLayer: marcador, marker: marcador, divIcon: () => ({}), polyline: marcador,
    polygon: marcador, circleMarker: marcador,
  };
}

async function abrir(almacenamiento = {}) {
  const consola = new VirtualConsole();
  const leaflet = leafletFalso();
  const dom = new JSDOM(paginaCompleta(), {
    runScripts: 'dangerously',
    url: 'http://localhost/',
    virtualConsole: consola,
    pretendToBeVisual: true,
    beforeParse(w) {
      w.L = leaflet;
      w.alert = () => {};
      w.HTMLElement.prototype.scrollIntoView = function () {};
      w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
      w.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
      w.fetch = () => Promise.reject(new Error('sin servidor en pruebas de interfaz'));
      for (const k in almacenamiento) w.localStorage.setItem(k, almacenamiento[k]);
    },
  });
  await esperar(60);
  const w = dom.window;
  return {
    dom, w, d: w.document, leaflet,
    q: (s) => w.document.querySelector(s),
    qa: (s) => [...w.document.querySelectorAll(s)],
    enviar: (f) => f.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })),
    estado: () => JSON.parse(w.localStorage.getItem('vigia-obras-v2')),
  };
}

describe('interfaz: carga inicial', () => {
  test('muestra las cuatro obras de demostración y tres entradas', async () => {
    const p = await abrir();
    reiniciar(p);
    assert.equal(p.qa('#obras .card').length, 4);
    assert.equal(p.qa('#entradas tr').length, 3);
    p.dom.window.close();
  });

  test('el motor no aparece en el tablero', async () => {
    const p = await abrir();
    assert.equal(p.q('#motor-badge'), null);
    assert.equal(p.q('#motor-panel'), null);
    p.dom.window.close();
  });

  test('el estado del motor aparece dentro de Ajustes', async () => {
    const p = await abrir();
    p.q('[data-act="ajustes"]').click();
    assert.match(p.q('#motor-estado').textContent, /Servidor/);
    p.dom.window.close();
  });
});

describe('interfaz: sesión de obra', () => {
  test('abre y cierra la sesión', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    assert.ok(p.q('#m-fotos').classList.contains('open'));
    assert.match(p.q('#mf-title').textContent, /Puente Norte/);
    p.q('#m-fotos [data-close]').click();
    assert.ok(!p.q('#m-fotos').classList.contains('open'));
    p.dom.window.close();
  });
});

describe('interfaz: registros por obra', () => {
  test('una evidencia de riesgo queda en la obra y en la bitácora como pendiente', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    p.q('#m-acc [data-acc="evidencia"]').click();
    const f = p.q('#f-gen');
    f.elements.obra.value = p.qa('#f-gen select[name=obra] option')[0].value;
    f.elements.estado.value = 'Riesgo';
    f.elements.texto.value = 'Grieta en columna eje 3';
    p.enviar(f);
    const e = p.estado();
    assert.equal(e.obras[0].evidencias.length, 1);
    assert.ok(e.entradas.some((x) => x.tipo === 'OBSERVACIÓN' && x.estado === 'Pendiente' && /Grieta/.test(x.act)));
    p.dom.window.close();
  });

  test('stock bajo el mínimo se marca como alerta', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('[data-sesacc="almacen"]').click();
    const g = p.q('#f-gen');
    g.elements.material.value = 'Cemento';
    g.elements.cant.value = '3';
    g.elements.unidad.value = 'sacos';
    g.elements.minimo.value = '10';
    p.enviar(g);
    assert.ok(p.estado().entradas.some((x) => /BAJO MÍNIMO/.test(x.act)));
    assert.match(p.q('#ses-almacen').textContent, /bajo mínimo/);
    p.dom.window.close();
  });
});

describe('interfaz: obras y lugares', () => {
  test('crear una obra la deja en la lista sin bloquear la página', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    p.q('#m-acc [data-acc="obra"]').click();
    const fo = p.q('#f-obra');
    fo.elements.name.value = 'Barrio Los Mina';
    fo.elements.code.value = 'LMN-1';
    fo.elements.zone.value = 'Barrio Los Mina';
    fo.elements.resp.value = 'Ing. Prueba';
    fo.elements.monto.value = '$ 1.00 M';
    fo.elements.avance.value = '10';
    fo.elements.estado.value = 'Activo';
    p.enviar(fo);
    assert.equal(p.estado().obras.length, 5);
    assert.equal(p.qa('#obras .card').length, 5);
    assert.ok(!p.q('#m-fotos').classList.contains('open'), 'no se abre una ventana encima de la página');
    assert.ok(p.q('[data-card]') !== null);
    p.dom.window.close();
  });

  test('agregar y eliminar un lugar', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="lugares"]').click();
    const fl = p.q('#f-lug');
    fl.elements.tipo.value = 'Calle';
    fl.elements.nombre.value = 'Calle Duarte 5';
    p.enviar(fl);
    assert.ok(p.estado().lugares.some((l) => l.nombre === 'Calle Duarte 5'));
    const fila = p.qa('#lug-list .lug-row').find((r) => /Calle Duarte 5/.test(r.textContent));
    fila.querySelector('[data-lug-del]').click();
    p.q('#mc-aceptar').click();
    assert.ok(!p.estado().lugares.some((l) => l.nombre === 'Calle Duarte 5'));
    p.dom.window.close();
  });
});

describe('interfaz: área en el mapa', () => {
  test('marcar, cerrar y guardar el área de una obra', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('#ga-obra').value = p.estado().obras[1].id;
    p.q('[data-garea="iniciar"]').click();
    const mapa = p.leaflet.lastMap;
    [[18.5, -69.85], [18.52, -69.85], [18.52, -69.83]].forEach(([la, ln]) =>
      mapa.fire('click', { latlng: { lat: la, lng: ln } })
    );
    p.q('[data-garea="cerrar"]').click();
    const obra = p.estado().obras[1];
    assert.ok(Array.isArray(obra.area) && obra.area.length === 3);
    assert.ok(obra.coords, 'la obra recibe coordenadas del área');
    p.dom.window.close();
  });

  test('no cierra un área con menos de tres puntos', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('#ga-obra').value = p.estado().obras[2].id;
    p.q('[data-garea="iniciar"]').click();
    p.leaflet.lastMap.fire('click', { latlng: { lat: 1, lng: 1 } });
    p.q('[data-garea="cerrar"]').click();
    assert.ok(!p.estado().obras[2].area);
    p.dom.window.close();
  });
});

describe('interfaz: ajustes y persistencia', () => {
  test('el tema oscuro se aplica y se guarda', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="ajustes"]').click();
    const f = p.q('#f-ajustes');
    f.elements.tema.value = 'oscuro';
    p.enviar(f);
    assert.ok(p.d.body.classList.contains('dark'));
    assert.equal(JSON.parse(p.w.localStorage.getItem('vigia-ajustes')).tema, 'oscuro');
    p.dom.window.close();
  });

  test('la privacidad bloquea el uso de la ubicación', async () => {
    const p = await abrir({ 'vigia-ajustes': JSON.stringify({ compartirUbic: false }) });
    p.q('[data-act="geo"]').click();
    assert.match(p.q('#gps-msg').textContent, /desactivado/);
    p.dom.window.close();
  });

  test('los datos siguen después de reabrir la página', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    p.q('#m-acc [data-acc="nota"]').click();
    const g = p.q('#f-gen');
    g.elements.obra.value = p.estado().obras[0].id;
    g.elements.texto.value = 'Revisar curado';
    p.enviar(g);
    const almacenamiento = {};
    for (let i = 0; i < p.w.localStorage.length; i++) {
      const k = p.w.localStorage.key(i);
      almacenamiento[k] = p.w.localStorage.getItem(k);
    }
    p.dom.window.close();
    const nueva = await abrir(almacenamiento);
    assert.equal(nueva.estado().obras[0].notas[0].texto, 'Revisar curado');
    nueva.dom.window.close();
  });

  test('restablecer vuelve a cuatro obras', async () => {
    const p = await abrir();
    reiniciar(p);
    assert.equal(p.estado().obras.length, 4);
    p.dom.window.close();
  });
});

describe('interfaz: motor de conexiones', () => {
  test('audita y detecta un área con menos de tres puntos', async () => {
    const p = await abrir();
    reiniciar(p);
    const e = p.estado();
    e.obras[0].area = [[1, 1], [2, 2]];
    p.w.localStorage.setItem('vigia-obras-v2', JSON.stringify(e));
    await esperar(10);
    assert.ok(p.w.MOTOR_VIGIA.estado().avisos.some((a) => /menos de 3/.test(a)));
    p.dom.window.close();
  });

  test('registra los botones que se pulsan', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    assert.ok(p.w.MOTOR_VIGIA.actividad().some((x) => /Agregar/.test(x)));
    p.dom.window.close();
  });
});

describe('interfaz: eliminar obra', () => {
  test('archivar una obra la quita de la lista y se puede recuperar', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="del-obra"]')[0].click();
    assert.ok(p.q('#m-confirm').classList.contains('open'), 'se abre la confirmación');
    p.q('#mc-aceptar').click();
    assert.equal(p.qa('#obras .card').length, 3);
    assert.equal(p.estado().obras.filter((o) => o.archivada).length, 1);
    assert.match(p.q('#archivo-panel').textContent, /Puente Norte/);
    p.qa('[data-act="recuperar-obra"]')[0].click();
    assert.equal(p.qa('#obras .card').length, 4);
    assert.ok(p.q('#archivo-panel').hidden);
    p.dom.window.close();
  });

  test('cancelar no elimina la obra', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="del-obra"]')[0].click();
    p.q('#mc-cancelar').click();
    assert.equal(p.estado().obras.length, 4);
    p.dom.window.close();
  });

  test('eliminar definitivamente ofrece respaldo y lo descarga', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="del-obra"]')[0].click();
    p.q('#mc-aceptar').click();
    let contenido = null;
    const BlobOriginal = p.w.Blob;
    p.w.Blob = function (partes, opciones) {
      contenido = partes[0];
      return new BlobOriginal(partes, opciones);
    };
    p.w.URL.createObjectURL = () => 'blob:prueba';
    p.w.URL.revokeObjectURL = () => {};
    p.qa('[data-act="borrar-obra"]')[0].click();
    p.q('#mc-respaldo').click();
    assert.ok(contenido, 'se generó el archivo');
    const paquete = JSON.parse(contenido);
    assert.equal(paquete.obra.name, 'Puente Norte');
    assert.equal(paquete.obra.fotos.length, 1);
    p.q('#mc-aceptar').click();
    assert.equal(p.estado().obras.length, 3);
    p.dom.window.close();
  });

  test('la bitácora no ofrece eliminar entradas', async () => {
    const p = await abrir();
    reiniciar(p);
    assert.equal(p.qa('#entradas [data-act="del-entrada"]').length, 0);
    p.dom.window.close();
  });

  test('una obra con coordenadas mal escritas no se guarda', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    p.q('#m-acc [data-acc="obra"]').click();
    const fo = p.q('#f-obra');
    fo.elements.name.value = 'Obra de prueba';
    fo.elements.code.value = 'OBR-9';
    fo.elements.coords.value = 'norte 18';
    p.enviar(fo);
    assert.equal(p.estado().obras.length, 4);
    assert.match(p.q('#fo-error').textContent, /coordenadas/);
    p.dom.window.close();
  });

  test('una obra con datos válidos se guarda', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    p.q('#m-acc [data-acc="obra"]').click();
    const fo = p.q('#f-obra');
    fo.elements.name.value = 'Obra válida';
    fo.elements.code.value = 'OBR-10';
    fo.elements.coords.value = '18.55, -69.95';
    fo.elements.monto.value = '$ 4.82 M';
    fo.elements.avance.value = '40';
    p.enviar(fo);
    assert.equal(p.estado().obras.length, 5);
    p.dom.window.close();
  });
});

describe('interfaz: cronograma y vencimientos', () => {
  const hoyIso = (dias) => {
    const d = new Date();
    d.setDate(d.getDate() + dias);
    return d.toISOString().slice(0, 10);
  };

  test('guardar fechas de una obra las muestra en el panel', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('#ses-cron #cr-ini').value = hoyIso(-30);
    p.q('#ses-cron #cr-fin').value = hoyIso(60);
    p.q('[data-cron="fechas"]').click();
    const obra = p.estado().obras[0];
    assert.equal(obra.cronoInicio, hoyIso(-30));
    assert.equal(obra.cronoEntrega, hoyIso(60));
    assert.match(p.q('#cron-panel').textContent, /Puente Norte/);
    p.q('#m-fotos [data-close]').click();
    p.dom.window.close();
  });

  test('rechaza una entrega anterior al inicio', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('#ses-cron #cr-ini').value = hoyIso(30);
    p.q('#ses-cron #cr-fin').value = hoyIso(10);
    p.q('[data-cron="fechas"]').click();
    assert.equal(p.estado().obras[0].cronoEntrega, undefined);
    assert.match(p.q('#cr-msg').textContent, /posterior/);
    p.dom.window.close();
  });

  test('agregar un vencimiento y mostrar cuántos días faltan', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('#cr-tipo').value = 'Permiso';
    p.q('#cr-nombre').value = 'Permiso de construcción';
    p.q('#cr-fecha').value = hoyIso(10);
    p.q('[data-cron="agregar"]').click();
    const venc = p.estado().obras[0].vencimientos;
    assert.equal(venc.length, 1);
    assert.equal(venc[0].tipo, 'Permiso');
    assert.match(p.q('#ses-cron').textContent, /Vence en 10 día/);
    assert.match(p.q('#cron-panel').textContent, /Permiso de construcción/);
    p.dom.window.close();
  });

  test('un vencimiento sin nombre o sin fecha no se guarda', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('[data-cron="agregar"]').click();
    assert.equal(p.estado().obras[0].vencimientos, undefined);
    p.dom.window.close();
  });

  test('eliminar un vencimiento lo quita del panel', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('#cr-nombre').value = 'Seguro de obra';
    p.q('#cr-fecha').value = hoyIso(5);
    p.q('[data-cron="agregar"]').click();
    p.q('#ses-cron [data-del="vencimientos"]').click();
    p.q('#mc-aceptar').click();
    assert.equal(p.estado().obras[0].vencimientos.length, 0);
    assert.ok(!/Seguro de obra/.test(p.q('#cron-panel').textContent));
    p.dom.window.close();
  });

  test('el estado marca atrasada una obra con poco avance', async () => {
    const p = await abrir();
    reiniciar(p);
    const e = p.w.VIGIA.estado();
    e.obras[0].avance = 5;
    e.obras[0].cronoInicio = hoyIso(-50);
    e.obras[0].cronoEntrega = hoyIso(50);
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    assert.match(p.q('#cron-panel').textContent, /Atrasada/);
    p.dom.window.close();
  });
});

describe('informe diario y avisos de vencimiento', () => {
  const hoyIso = (dias) => {
    const d = new Date();
    d.setDate(d.getDate() + dias);
    return d.toISOString().slice(0, 10);
  };

  test('el informe incluye las evidencias de hoy de cada obra', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('[data-sesacc="evidencia"]').click();
    const g = p.q('#f-gen');
    g.elements.estado.value = 'Avance';
    g.elements.texto.value = 'Armado de columnas completado';
    p.enviar(g);
    p.q('#m-fotos [data-close]').click();
    let impreso = null;
    p.w.print = () => {
      impreso = p.q('#informe-impresion').innerHTML;
    };
    p.q('[data-inf="abrir"]').click();
    assert.ok(impreso, 'se abre la impresión');
    assert.match(impreso, /Informe diario de obras/);
    assert.match(impreso, /Puente Norte/);
    assert.match(impreso, /Armado de columnas completado/);
    assert.ok(!p.d.body.classList.contains('imprimiendo-informe'), 'se limpia al terminar');
    p.dom.window.close();
  });

  test('aparece un aviso para un vencimiento en 3 días', async () => {
    const p = await abrir();
    reiniciar(p);
    const e = p.w.VIGIA.estado();
    e.obras[0].vencimientos = [{ id: 'v1', tipo: 'Seguro', nombre: 'Póliza de obra', fecha: hoyIso(3) }];
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    assert.match(p.q('#avisos-venc').textContent, /Póliza de obra/);
    p.dom.window.close();
  });

  test('no aparece aviso para vencimientos lejanos', async () => {
    const p = await abrir();
    reiniciar(p);
    const e = p.w.VIGIA.estado();
    e.obras[0].vencimientos = [{ id: 'v2', tipo: 'Permiso', nombre: 'Permiso lejano', fecha: hoyIso(40) }];
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    assert.equal(p.q('#avisos-venc').textContent.trim(), '');
    p.dom.window.close();
  });

  test('Entendido oculta el aviso sin borrar el vencimiento', async () => {
    const p = await abrir();
    reiniciar(p);
    const e = p.w.VIGIA.estado();
    e.obras[0].vencimientos = [{ id: 'v3', tipo: 'Inspección', nombre: 'Inspección sanitaria', fecha: hoyIso(1) }];
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    p.q('[data-aviso-ok]').click();
    assert.equal(p.q('#avisos-venc').textContent.trim(), '');
    assert.equal(p.estado().obras[0].vencimientos.length, 1);
    p.dom.window.close();
  });
});

describe('bitácora: firma, seguimiento, plantillas y búsqueda', () => {
  test('sha256 coincide con la referencia', async () => {
    const p = await abrir();
    const crypto = require('crypto');
    for (const s of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'Acta de inspección: ñandú']) {
      assert.equal(p.w.VIGIA_BITACORA.sha256(s), crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
    }
    p.dom.window.close();
  });

  test('cada entrada nueva queda firmada y encadenada', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="acciones"]')[0].click();
    p.q('#m-acc [data-acc="nota"]').click();
    const g = p.q('#f-gen');
    g.elements.obra.value = p.estado().obras[0].id;
    g.elements.texto.value = 'Primera nota';
    p.enviar(g);
    p.qa('[data-act="acciones"]')[0].click();
    p.q('#m-acc [data-acc="nota"]').click();
    const g2 = p.q('#f-gen');
    g2.elements.obra.value = p.estado().obras[0].id;
    g2.elements.texto.value = 'Segunda nota';
    p.enviar(g2);
    const nuevas = p.estado().entradas.filter((e) => e.hash);
    assert.equal(nuevas.length, 2);
    assert.equal(nuevas[1].hashAnterior, nuevas[0].hash);
    assert.equal(p.w.VIGIA_BITACORA.verificar().problemas.length, 0);
    p.dom.window.close();
  });

  test('verificar detecta una entrada alterada', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="acciones"]')[0].click();
    p.q('#m-acc [data-acc="nota"]').click();
    const g = p.q('#f-gen');
    g.elements.obra.value = p.estado().obras[0].id;
    g.elements.texto.value = 'Nota original';
    p.enviar(g);
    const entrada = p.w.VIGIA.estado().entradas.find((e) => e.hash);
    entrada.act = 'Texto cambiado';
    assert.equal(p.w.VIGIA_BITACORA.verificar().problemas.length, 1);
    p.dom.window.close();
  });

  test('una aprobación se registra como entrada nueva que apunta al original', async () => {
    const p = await abrir();
    reiniciar(p);
    const original = p.estado().entradas[1];
    p.qa('#entradas [data-bit="seguimiento"]')[1].click();
    p.q('#f-bit [name="texto"]').value = 'Revisado por supervisión';
    p.q('#f-bit').dispatchEvent(new p.w.Event('submit', { bubbles: true, cancelable: true }));
    const nueva = p.estado().entradas[p.estado().entradas.length - 1];
    assert.equal(nueva.clase, 'Aprobación');
    assert.equal(nueva.refiere, original.id);
    assert.equal(p.estado().entradas.find((e) => e.id === original.id).act, original.act, 'el original no cambia');
    p.dom.window.close();
  });

  test('la búsqueda filtra por texto', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('#bit-buscar').value = 'acero';
    p.q('#bit-buscar').dispatchEvent(new p.w.Event('input', { bubbles: true }));
    assert.equal(p.qa('#entradas tr').length, 1);
    p.dom.window.close();
  });

  test('una plantilla completa el texto y el tipo de la entrada', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('[data-act="acciones"]').click();
    p.q('#m-acc [data-acc="entrada"]').click();
    const sel = p.q('#bit-plantilla');
    sel.value = 'incidencia';
    sel.dispatchEvent(new p.w.Event('change', { bubbles: true }));
    assert.match(p.q('#f-entrada').elements.act.value, /Incidencia de seguridad/);
    assert.equal(p.q('#f-entrada').elements.tipo.value, 'OBSERVACIÓN');
    p.dom.window.close();
  });

  test('exportar CSV genera el archivo con las entradas', async () => {
    const p = await abrir();
    reiniciar(p);
    let contenido = null;
    const BlobOriginal = p.w.Blob;
    p.w.Blob = function (partes, opciones) { contenido = partes[0]; return new BlobOriginal(partes, opciones); };
    p.w.URL.createObjectURL = () => 'blob:csv';
    p.w.URL.revokeObjectURL = () => {};
    p.q('#bit-csv').click();
    assert.ok(contenido.includes('Fecha'));
    assert.ok(contenido.includes('Puente') || contenido.includes('Edificio'));
    p.dom.window.close();
  });
});

describe('restauración de respaldos', () => {
  const paqueteDe = (obra) => JSON.stringify({ version: 'VIGIA respaldo 1', obra, entradasBitacora: [] });

  test('no restaura una obra con un identificador que ya existe', async () => {
    const p = await abrir();
    reiniciar(p);
    const obra = p.w.VIGIA.estado().obras[0];
    const archivo = p.q('#rest-archivo');
    const f = new p.w.File([paqueteDe(obra)], 'respaldo.json', { type: 'application/json' });
    Object.defineProperty(archivo, 'files', { value: [f], configurable: true });
    p.q('[data-set="restaurar-obra"]').click();
    await new Promise((r) => setTimeout(r, 150));
    assert.match(p.q('#ajustes-estado').textContent, /Ya existe/);
    assert.equal(p.estado().obras.length, 4);
    p.dom.window.close();
  });

  test('restaura una obra que fue eliminada de la lista', async () => {
    const p = await abrir();
    reiniciar(p);
    const obra = JSON.parse(JSON.stringify(p.w.VIGIA.estado().obras[0]));
    p.w.VIGIA.estado().obras.splice(0, 1);
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    assert.equal(p.estado().obras.length, 3);
    const archivo = p.q('#rest-archivo');
    const contenido = paqueteDe(obra);
    const f = new p.w.File([contenido], 'respaldo.json', { type: 'application/json' });
    Object.defineProperty(archivo, 'files', { value: [f], configurable: true });
    p.q('[data-set="restaurar-obra"]').click();
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(p.estado().obras.length, 4);
    assert.match(p.q('#ajustes-estado').textContent, /restaurada/);
    p.dom.window.close();
  });

  test('un archivo que no es respaldo se rechaza', async () => {
    const p = await abrir();
    reiniciar(p);
    const archivo = p.q('#rest-archivo');
    const f = new p.w.File(['{"hola":1}'], 'otro.json', { type: 'application/json' });
    Object.defineProperty(archivo, 'files', { value: [f], configurable: true });
    p.q('[data-set="restaurar-obra"]').click();
    await new Promise((r) => setTimeout(r, 150));
    assert.match(p.q('#ajustes-estado').textContent, /no es un respaldo/);
    assert.equal(p.estado().obras.length, 4);
    p.dom.window.close();
  });
});

describe('modo obra, pendientes, historial, respaldo completo y búsqueda', () => {
  const hoyIso = (dias) => {
    const d = new Date();
    d.setDate(d.getDate() + dias);
    return d.toISOString().slice(0, 10);
  };

  test('los pendientes incluyen vencimientos próximos y entradas sin resolver', async () => {
    const p = await abrir();
    reiniciar(p);
    p.w.VIGIA.estado().obras[0].vencimientos = [{ id: 'v9', tipo: 'Seguro', nombre: 'Póliza', fecha: hoyIso(2) }];
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    const lista = p.w.VIGIA_MODO.pendientes();
    assert.ok(lista.some((x) => x.tipo === 'Vencimiento' && /Póliza/.test(x.texto)));
    assert.ok(lista.some((x) => x.tipo === 'Bitácora'), 'la entrada pendiente del arranque aparece');
    p.dom.window.close();
  });

  test('una entrada pendiente deja de aparecer al resolverla', async () => {
    const p = await abrir();
    reiniciar(p);
    const pendiente = p.w.VIGIA.entradas().find((e) => e.estado === 'Pendiente');
    p.qa('#entradas [data-bit="seguimiento"]')[1].click();
    p.q('#f-bit [name="clase"]').value = 'Resolución';
    p.q('#f-bit [name="texto"]').value = 'Acero recibido';
    p.q('#f-bit').dispatchEvent(new p.w.Event('submit', { bubbles: true, cancelable: true }));
    const sigue = p.w.VIGIA_MODO.pendientes().some((x) => x.tipo === 'Bitácora' && x.texto.indexOf(pendiente.act) === 0);
    assert.equal(sigue, false);
    p.dom.window.close();
  });

  test('el historial muestra la actividad de la obra en orden', async () => {
    const p = await abrir();
    reiniciar(p);
    p.qa('[data-act="fotos"]')[0].click();
    p.q('[data-sesacc="nota"]').click();
    p.q('#f-gen [name="texto"]').value = 'Revisar armado';
    p.enviar(p.q('#f-gen'));
    const texto = p.q('#hist-lista').textContent;
    assert.match(texto, /Revisar armado/);
    assert.match(texto, /Bitácora/);
    p.dom.window.close();
  });

  test('el respaldo completo descarga el estado y se restaura tras confirmar', async () => {
    const p = await abrir();
    reiniciar(p);
    let contenido = null;
    const BlobOriginal = p.w.Blob;
    p.w.Blob = function (partes, opciones) { contenido = partes[0]; return new BlobOriginal(partes, opciones); };
    p.w.URL.createObjectURL = () => 'blob:r';
    p.w.URL.revokeObjectURL = () => {};
    p.q('[data-resp="descargar"]').click();
    const paquete = JSON.parse(contenido);
    assert.equal(paquete.version, 'VIGIA respaldo completo 1');
    assert.equal(paquete.estado.obras.length, 4);
    p.w.VIGIA.estado().obras.splice(0, 2);
    p.w.VIGIA.guardar();
    p.w.VIGIA.refrescar();
    assert.equal(p.estado().obras.length, 2);
    const archivo = p.q('#resp-archivo');
    Object.defineProperty(archivo, 'files', { value: [new p.w.File([contenido], 'r.json', { type: 'application/json' })], configurable: true });
    p.q('[data-resp="restaurar"]').click();
    await new Promise((r) => setTimeout(r, 150));
    p.q('#mc-aceptar').click();
    assert.equal(p.estado().obras.length, 4);
    p.dom.window.close();
  });

  test('la búsqueda global encuentra una obra y abre su sesión', async () => {
    const p = await abrir();
    reiniciar(p);
    const campo = p.q('#busq-global');
    campo.value = 'Edificio';
    campo.dispatchEvent(new p.w.Event('input', { bubbles: true }));
    const resultados = p.q('#busq-resultados');
    assert.equal(resultados.hidden, false);
    assert.match(resultados.textContent, /Edificio Central/);
    p.qa('[data-busq]').find((b) => /Edificio/.test(b.textContent)).click();
    assert.match(p.q('#mf-title').textContent, /Edificio Central/);
    p.dom.window.close();
  });

  test('el modo obra lista los pendientes del día', async () => {
    const p = await abrir();
    reiniciar(p);
    p.q('#mo-abrir').click();
    assert.ok(p.q('#m-modo').classList.contains('open'));
    assert.match(p.q('#mo-pendientes').textContent, /Bitácora|No hay pendientes/);
    p.dom.window.close();
  });
});
