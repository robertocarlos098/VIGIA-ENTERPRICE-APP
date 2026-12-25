'use strict';
/* Anuncios solo del admin, version 3.1.5.8.0X y aviso de actualizacion.
   La publica solo recibe el anuncio activo; no tiene menu de anuncios. */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { crearServidor, AlmacenArchivo } = require('../01-Backend/server.js');

function pedir(puerto, metodo, ruta, cuerpo, headers) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo == null ? null : JSON.stringify(cuerpo);
    const req = http.request({
      host: '127.0.0.1', port: puerto, path: ruta, method: metodo,
      headers: Object.assign({ 'Content-Type': 'application/json',
        'Content-Length': datos ? Buffer.byteLength(datos) : 0 }, headers || {})
    }, (res) => {
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => {
        const texto = Buffer.concat(partes).toString('utf8');
        let json = null;
        try { json = JSON.parse(texto); } catch (e) { /* no es json */ }
        resolve({ status: res.statusCode, headers: res.headers, json, texto });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

async function main() {
  const raiz = path.join(__dirname, '..');
  const publica = fs.readFileSync(
    path.join(raiz, '02-Frontend', '01-Publica', 'index.html'), 'utf8');
  const privada = fs.readFileSync(
    path.join(raiz, '02-Frontend', '02-Privada', 'index.html'), 'utf8');
  const sw = fs.readFileSync(
    path.join(raiz, '02-Frontend', '03-Compartido', 'service-worker.js'), 'utf8');

  const versionApp = (publica.match(/var VERSION_APP='([^']+)';/) || [])[1];
  assert.ok(/^\d+\.\d+\.\d+UI$/.test(versionApp || ''), 'version publica actual: ' + versionApp);
  assert.ok(privada.includes("var VERSION_ADMIN = '3.11.59UI';"),
    'admin intacto en su version');
  assert.ok(publica.includes('/api/version?actual='), 'publica revisa version en Render');
  assert.ok(privada.includes('/api/version?actual='), 'admin revisa version en Render');
  assert.ok(publica.includes("5*60*1000"), 'publica revisa actualizaciones con la app abierta');
  assert.ok(privada.includes("5*60*1000"), 'admin revisa actualizaciones con la app abierta');
  assert.ok(privada.includes("['anuncios','Anuncios']"), 'menu Anuncios solo en admin');
  assert.ok(!publica.includes("['anuncios','Anuncios']"), 'publica sin menu Anuncios');
  assert.ok(publica.includes('id="vigia-anuncio"'), 'la caja queda vacia y oculta');
  assert.ok(!publica.includes('vigia-instalar-js') && !publica.includes('Instalar VIGIA'), 'sin boton Instalar VIGIA fuera ni dentro');
  assert.ok(publica.includes('#vigia-anuncio{display:none!important}'), 'el anuncio no sale grande en el tablero');
  assert.ok(publica.includes('anuncios.forEach') && publica.includes('x.enlace'), 'los anuncios llegan a la campana con su enlace');
  assert.ok(publica.includes('claveAnuncio') && publica.includes('vigia-anuncios-vistos') && publica.includes('noti-nuevo'), 'la campana cuenta anuncios reales sin ver y los marca Nuevo');
  assert.ok(publica.includes('marcarAnunciosVistos') && !publica.includes('vigia-campana-vista'), 'el numero baja al verlos, no por total de avisos');
  assert.ok(privada.includes('ya llega a la campana de notificaciones'), 'el admin confirma que el anuncio salio a notificaciones');
  assert.ok(publica.includes('#vigia-login{position:fixed;inset:0;height:auto;min-height:100dvh'), 'login a pantalla completa en movil');
  assert.ok(publica.includes('__vigiaMiPosicion') && publica.includes('getCurrentPosition'), 'mi ubicacion pide lectura rapida y te lleva a tu punto');
  assert.ok(publica.includes('map.setView(ll,Math.max(map.getZoom()||16,16),{animate:false})'), 'mi ubicacion sin vuelo animado que friza el movil');
  assert.ok(sw.includes('vigia-red-primero-' + versionApp + '-v'),
    'cache nueva de la version actual');
  assert.ok(sw.includes('SKIP_WAITING'), 'service worker aplica la actualizacion');
  assert.ok(publica.includes('tocar no marca azul') && publica.includes('button,button *,[data-act],[data-act] *'), 'menus sin marca azul al tocar');
  assert.ok(publica.includes('body:not(.dark):not(.alto-contraste) .menu-lista'), 'tema claro claro en menus');
  assert.ok(publica.includes('class="fotos-conteo"') && publica.includes('class="fotos-abrir"'), 'fotos de obra visibles');
  assert.ok(publica.includes('.card .fotos{') && publica.includes('min-height:42px'), 'accion de fotos coherente');
  assert.ok(privada.includes('body:not(.tema-oscuro) aside') && privada.includes('button,button *,[data-act],[data-act] *,summary,summary *') && privada.includes("document.documentElement.style.colorScheme=temaAdmin==='oscuro'?'dark':'light'"), 'admin claro y sin marca azul');
  assert.ok(publica.includes('pf-actualizar-ahora'), 'boton Actualizar dentro de Informacion del software');
  assert.ok(publica.includes('vigia-actualizacion-disponible'), 'actualizacion avisa a la campana');
  assert.ok(publica.includes('.head{justify-content:space-between!important;width:min(960px,100%)'), 'logo a la izquierda y Ajustes alineado con el marco');
  assert.ok(publica.includes('Cabecera como la referencia del cliente'), 'cabecera como la referencia');
  assert.ok(publica.includes('body.dark .gps-coords'), 'coordenadas GPS claras en tema claro');
  assert.ok(!publica.includes('background:rgba(17,24,39,.78)'), 'sin mancha negra en el GPS');
  assert.ok(publica.includes('vigia-latido'), 'latido para que la app no se duerma');
  assert.ok(publica.includes('vigia-smooth-css'), 'interfaz suave');
  const servidorJs = fs.readFileSync(path.join(raiz,'01-Backend','server.js'),'utf8');
  assert.ok(servidorJs.includes('Strict-Transport-Security'), 'HTTPS con HSTS');
  assert.ok(servidorJs.includes('ENABLE ROW LEVEL SECURITY'), 'politicas de base de datos');
  assert.ok(servidorJs.includes('registrarSeguridad'), 'registro de seguridad');
  assert.ok(servidorJs.includes("rol: 'administrador'"), 'rol en la sesion admin');
  assert.ok(publica.includes("textContent='Menú obra'"), 'arriba dice Menu obra');
  assert.ok(!publica.includes('Sesión de obra - '), 'sin nombre de obra arriba');
  assert.ok(!publica.includes("btnEnlace.textContent='Enlace cliente'"), 'sin Enlace cliente duplicado en la sesion');
  assert.ok(publica.includes('vigia-link-cliente'), 'el enlace del cliente sigue en Ajustes');
  assert.ok(publica.includes('m-informe-diario') && publica.includes('max-width:560px'), 'informe diario en ventana pequena');
  assert.ok(publica.includes('Qué se actualizó'), 'el aviso dice que se actualizo');
  assert.ok(servidorJs.includes('novedadesAppServida'), 'el servidor entrega las novedades');
  assert.ok(publica.includes('width:min(880px,100%)'), 'clima mas pequeno');
  assert.ok(!publica.includes('.vi-panel{width:min(1040px'), 'clima ya no abarca tanto');
  assert.ok(privada.includes("['clima','Clima']"), 'clima en el menu del admin');
  assert.ok(privada.includes('vClimaAdmin') && privada.includes('Solo lectura'), 'clima admin solo consulta');
  assert.ok(publica.includes('#vigia-campana{width:40px;min-width:40px;height:40px'), 'campana pequena, circunferencia de 40 a la altura de Ajustes');
  assert.ok(publica.includes('.head .marca img{width:88px;height:88px'), 'logo grande solo a la izquierda');
  assert.ok(publica.includes('#vigia-notificaciones{position:fixed;z-index:1300;top:92px;right:max(14px,calc((100vw - 960px)/2))'), 'panel de notificaciones pegado a la campana, alineado con el marco');
  assert.ok(fs.readFileSync(path.join(raiz,'01-Backend','server.js'),'utf8').includes('[a-z]*)+'), 'servidor lee la version completa con letra');
  assert.ok(publica.includes('var EXTRAS=\'[data-act="pdf"],#bit-csv'), 'informe diario PDF fuera de extras');
  assert.ok(!publica.includes('var EXTRAS=\'[data-inf="abrir"]'), 'informe diario PDF no abre Ajustes ni Planes');
  assert.ok(publica.includes('function seed(){ return {esquema:2, obras:[], entradas:[], lugares:[], cuenta:{}}; }'), 'cliente nuevo entra sin obras');
  assert.ok(!publica.includes('obra de ejemplo'), 'sin obra de ejemplo para clientes nuevos');
  assert.ok(!publica.includes('Perfil como las apps de hoy'), 'Perfil sin comentario');
  assert.ok(publica.includes('<h3>Perfil</h3></div></div>'), 'Perfil solo con titulo');
  assert.ok(publica.includes('Pantalla y brillo'), 'seccion Pantalla y brillo');
  assert.ok(publica.includes('id="pf-brillo"'), 'control de brillo');
  assert.ok(publica.includes('id="pf-pantalla-encendida"'), 'mantener pantalla encendida');
  assert.ok(publica.includes("navigator.wakeLock.request('screen')"), 'Wake Lock real');
  assert.ok(publica.includes('Privacidad y seguridad'), 'Privacidad y seguridad');
  assert.ok(publica.includes('Información del software'), 'Informacion del software');
  assert.ok(publica.includes('id="pf-version-app"'), 'version dentro de Informacion');
  assert.ok(publica.includes("['Preferencias',['Pantalla','Tipo de letra','Mapa','Dock y tamaño','Idiomas']]"), 'Pantalla en Preferencias');
  assert.ok(publica.includes("['Sistema',['Almacenamiento','Privacidad','Información']]"), 'Sistema cierra en orden');
  assert.ok(publica.includes("['Cuenta',['IA de VIGIA','Notificaciones','Link de mi cliente']]"), 'Link de mi cliente en Cuenta');

  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-anuncios-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
      RESPALDO_AUTOMATICO: 'false'
    },
    almacen,
    validarToken: async () => {
      const e = new Error('sin sesion'); e.status = 401; throw e;
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  try {
    let r = await pedir(puerto, 'GET', '/api/version');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.version, versionApp);
    assert.strictEqual(r.json.backend, versionApp);
    assert.ok(String(r.headers['cache-control']).includes('no-store'));

    r = await pedir(puerto, 'GET', '/api/anuncios');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.anuncios, []);

    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_anuncios',
      value: { id: 'AN-1', titulo: 'No debe crear' }
    });
    assert.strictEqual(r.status, 401, 'sin sesion admin no se crea anuncio');

    r = await pedir(puerto, 'POST', '/api/admin/login',
      { usuario: 'admin', contrasena: 'clave-admin-prueba' });
    assert.strictEqual(r.status, 200, r.texto);
    const admin = {
      Authorization: 'Bearer ' + r.json.token,
      'X-Admin-Session': r.json.token
    };

    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_anuncios',
      value: {
        id: 'AN-1', titulo: 'Nueva funcion', texto: 'Ya disponible',
        enlace: 'example.com/vigia', boton: 'Ver', activo: true, orden: 2
      }
    }, admin);
    assert.strictEqual(r.status, 201, r.texto);
    assert.strictEqual(r.json.value.enlace, 'https://example.com/vigia');

    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_anuncios',
      value: { id: 'AN-2', titulo: 'Pausado', activo: false, orden: 1 }
    }, admin);
    assert.strictEqual(r.status, 201, r.texto);

    r = await pedir(puerto, 'GET', '/api/anuncios');
    assert.strictEqual(r.json.anuncios.length, 1);
    assert.strictEqual(r.json.anuncios[0].titulo, 'Nueva funcion');
    assert.ok(!('activo' in r.json.anuncios[0]), 'no salen datos internos');

    /* En vivo: la app abierta escucha /api/eventos y al publicar el
       admin le llega el evento anuncios sin recargar. Se crea con el
       formato exacto que manda el panel admin: {action, args:{...}}. */
    const eventoEnVivo = new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port: puerto, path: '/api/eventos' }, (res) => {
        let datos = '';
        const limite = setTimeout(() => { req.destroy(); reject(new Error('sin evento anuncios en vivo')); }, 6000);
        res.on('data', async (c) => {
          datos += c.toString('utf8');
          if (datos.includes('event: listo') && !datos.includes('creando')) {
            datos += 'creando';
            const creado = await pedir(puerto, 'POST', '/api/admin/acciones', {
              action: 'records.create',
              args: { collection: 'nexgile_anuncios', id: 'AN-3',
                value: { id: 'AN-3', titulo: 'Anuncio en vivo', texto: 'Llega a la campana', activo: true, orden: 0 } }
            }, admin);
            assert.strictEqual(creado.status, 201, creado.texto);
          }
          if (datos.includes('event: anuncios')) {
            clearTimeout(limite); req.destroy(); resolve(true);
          }
        });
      });
      req.on('error', reject);
    });
    assert.strictEqual(await eventoEnVivo, true, 'evento anuncios en vivo al publicar');

    r = await pedir(puerto, 'GET', '/api/anuncios');
    assert.ok(r.json.anuncios.some((a) => a.id === 'AN-3' && a.titulo === 'Anuncio en vivo'),
      'el anuncio del admin sale en /api/anuncios para la campana');

    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.delete',
      args: { collection: 'nexgile_anuncios', id: 'AN-3' }
    }, admin);
    assert.strictEqual(r.status, 200, r.texto);
    r = await pedir(puerto, 'GET', '/api/anuncios');
    assert.ok(!r.json.anuncios.some((a) => a.id === 'AN-3'), 'borrado ya no llega a la campana');

    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.replace', collection: 'nexgile_anuncios', id: 'AN-1',
      value: { id: 'AN-1', titulo: 'Nueva funcion', activo: false }
    }, admin);
    assert.strictEqual(r.status, 200, r.texto);

    r = await pedir(puerto, 'GET', '/api/anuncios');
    assert.deepStrictEqual(r.json.anuncios, [], 'pausado no sale en la publica');

    console.log('prueba-anuncios: OK');
  } finally {
    servidor.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
