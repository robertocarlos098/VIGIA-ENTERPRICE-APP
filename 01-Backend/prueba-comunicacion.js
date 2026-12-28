'use strict';
/* Prueba de comunicacion de VIGIA: arranca el backend real en local
   con datos temporales y comprueba las tres areas y las rutas base.
   Uso: node 01-Backend/prueba-comunicacion.js
   No toca produccion ni Supabase: sin DATABASE_URL usa archivo local. */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PUERTO = 3199;
const BASE = 'http://127.0.0.1:' + PUERTO;
const datos = path.join(os.tmpdir(), 'vigia-prueba-' + Date.now() + '.json');
const servidor = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
  env: Object.assign({}, process.env, {
    PORT: String(PUERTO),
    NODE_ENV: 'development',
    DATA_FILE: datos,
    SUPABASE_URL: 'https://oqsnuxcyoxohhfugqhyi.supabase.co',
    SUPABASE_ANON_KEY: 'clave-publica-de-prueba-123456',
    ADMIN_USER: 'admin-prueba',
    ADMIN_PASSWORD: 'clave-prueba',
    ADMIN_SESSION_SECRET: 'secreto-de-prueba'
  }),
  stdio: ['ignore', 'pipe', 'pipe']
});
let salida = '';
servidor.stdout.on('data', (d) => { salida += d; });
servidor.stderr.on('data', (d) => { salida += d; });

const resultados = [];
function comprobar(nombre, condicion, detalle) {
  resultados.push({ nombre, ok: !!condicion });
  console.log((condicion ? 'OK    ' : 'FALLO ') + nombre + (detalle ? ' - ' + detalle : ''));
}
const http = require('http');
function pedir(ruta, opciones) {
  const ops = opciones || {};
  return new Promise((resolve, reject) => {
    const req = http.request(BASE + ruta, {
      method: ops.method || 'GET',
      headers: ops.headers || {}
    }, (res) => {
      const partes = [];
      res.on('data', (d) => partes.push(d));
      res.on('end', () => {
        const texto = Buffer.concat(partes).toString('utf8');
        let cuerpo = {};
        try { cuerpo = JSON.parse(texto); } catch (e) { /* HTML o texto */ }
        resolve({ estado: res.statusCode,
                  tipo: res.headers['content-type'] || '', texto, cuerpo });
      });
    });
    req.on('error', reject);
    if (ops.body) req.write(ops.body);
    req.end();
  });
}
const jsonPost = (datosPost, cabeceras) => ({
  method: 'POST',
  headers: Object.assign({ 'Content-Type': 'application/json' }, cabeceras || {}),
  body: JSON.stringify(datosPost)
});

async function principal() {
  for (let i = 0; i < 60; i++) {
    try { await pedir('/api/salud'); break; }
    catch (e) { await new Promise((r) => setTimeout(r, 250)); }
  }
  const salud = await pedir('/api/salud');
  comprobar('GET /api/salud responde', salud.estado === 200 && salud.cuerpo.ok,
    'version ' + salud.cuerpo.version);
  comprobar('Version del backend 4.12.101UI', salud.cuerpo.version === '4.12.101UI');

  const configPagos = await pedir('/api/pagos/config');
  comprobar('Oferta publica en la moneda del admin DOP USD EUR',
    configPagos.estado === 200 && configPagos.cuerpo.monedaOferta === 'DOP' &&
    configPagos.cuerpo.tasasOferta && configPagos.cuerpo.tasasOferta.USD > 1 &&
    configPagos.cuerpo.tasasOferta.EUR > 1);
  const publica = await pedir('/');
  comprobar('GET / publica ingenieros', publica.estado === 200 &&
    publica.texto.includes("VERSION_APP='4.12.101UI'"));
  comprobar('Concepto movil pulido en la publica',
    publica.texto.includes('id="vigia-concepto-movil"') &&
    publica.texto.includes('#gps-sec .gmap'));
  comprobar('Indicadores en barra fina, sin tarjetas grandes',
    publica.texto.includes('id="vigia-kpi-barra-fina"') &&
    publica.texto.includes('.resumen-sub{display:none!important}'));
  comprobar('Publica pinta la oferta con monedaOferta y tasasOferta',
    publica.texto.includes('config.monedaOferta') &&
    publica.texto.includes('config.tasasOferta'));
  const instalar = await pedir('/instalar');
  comprobar('GET /instalar misma publica', instalar.estado === 200 &&
    instalar.texto.length === publica.texto.length);
  const privada = await pedir('/privada');
  comprobar('GET /privada admin', privada.estado === 200 && privada.texto.includes('VIGIA'));
  const admin = await pedir('/admin');
  comprobar('GET /admin misma privada', admin.estado === 200);
  const cliente = await pedir('/cliente');
  comprobar('GET /cliente area de cliente', cliente.estado === 200 &&
    cliente.texto.includes('VIGIA'));

  comprobar('Publica ribbon y legal de fotos', publica.texto.includes('vigia-ribbon') &&
    publica.texto.includes('vigia-legal-mini-fotos') &&
    publica.texto.includes('mf-camara-permitir') &&
    publica.texto.includes('appSegura'));
  comprobar('Admin legal en letra pequena', privada.texto.includes('vigia-legal-mini-login'));
  comprobar('Cliente legal en letra pequena', cliente.texto.includes('vigia-legal-mini-cliente'));
  comprobar('Cliente recibe mensajes del admin', cliente.texto.includes('/api/mensajes'));
  comprobar('Politicas reales en las tres areas',
    publica.texto.includes('Datos que se guardan') &&
    publica.texto.includes('Cada archivo puede pesar hasta 4 MB') &&
    privada.texto.includes('Confidencialidad de los clientes') &&
    cliente.texto.includes('Enlace privado de consulta'));
  comprobar('Legal sin nota de ribbon',
    !publica.texto.includes('sin quitar el ribbon ni las funciones'));
  const manifest = await pedir('/03-Compartido/manifest.webmanifest');
  comprobar('Manifest de instalacion', manifest.estado === 200 &&
    manifest.cuerpo.short_name === 'VIGIA' &&
    Array.isArray(manifest.cuerpo.icons) && manifest.cuerpo.icons.length === 3);
  const sw = await pedir('/service-worker.js');
  comprobar('Service worker versionado sin cache de /api', sw.estado === 200 &&
    sw.texto.includes('4.12.101UI-v138') && sw.texto.includes("startsWith('/api/')"));
  const config = await pedir('/03-Compartido/01-configuracion.js');
  comprobar('Configuracion publica sin llave secreta', config.estado === 200 &&
    config.texto.includes('VIGIA_CONFIG') &&
    !config.texto.includes('SERVICE_ROLE') && !config.texto.includes('sb_secret'));
  for (const icono of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
                       'logo-vigia.png', 'og-vigia.png']) {
    const r = await pedir('/03-Compartido/' + icono);
    comprobar('Compartido ' + icono, r.estado === 200 && r.tipo.includes('image/png'));
  }

  const version = await pedir('/api/version');
  comprobar('GET /api/version alineada', version.estado === 200 &&
    version.cuerpo.versionPublica === '4.12.101UI' &&
    version.cuerpo.versionAdmin === '4.12.101UI');
  const anuncios = await pedir('/api/anuncios');
  comprobar('GET /api/anuncios responde lista', anuncios.estado === 200 &&
    Array.isArray(anuncios.cuerpo.anuncios));

  const loginMalo = await pedir('/api/admin/login',
    jsonPost({ usuario: 'admin-prueba', contrasena: 'mala' }));
  comprobar('Admin login clave mala rechazado', loginMalo.estado === 401);
  const login = await pedir('/api/admin/login',
    jsonPost({ usuario: 'admin-prueba', contrasena: 'clave-prueba' }));
  comprobar('Admin login correcto da token', login.estado === 200 &&
    login.cuerpo.ok && !!login.cuerpo.token);
  if (login.cuerpo.token) {
    const sesion = await pedir('/api/admin/sesion', {
      headers: { Authorization: 'Bearer ' + login.cuerpo.token }
    });
    comprobar('Admin sesion con token', sesion.estado === 200 && sesion.cuerpo.ok);
  }
  const motorSinSesion = await pedir('/api/motor/presupuesto',
    jsonPost({ partidas: [{ cantidad: 1, precioUnitario: 100 }] }));
  comprobar('Motor sin sesion rechazado', motorSinSesion.estado === 401);

  const codigoServidor = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  comprobar('Foto exige dueno, admin o enlace de su obra',
    codigoServidor.includes('aislamiento de archivos') &&
    codigoServidor.includes('vigia_usuario_archivos') &&
    codigoServidor.includes('vigia_admin_archivos'));
  comprobar('Publica y admin ponen cookie de archivos y la borran al salir',
    publica.texto.includes('vigia_usuario_archivos') &&
    privada.texto.includes('vigia_admin_archivos') &&
    publica.texto.includes("document.cookie='vigia_usuario_archivos=;") &&
    privada.texto.includes("document.cookie='vigia_admin_archivos=;"));
  comprobar('Estado local separado por cuenta en el mismo aparato',
    publica.texto.includes("vigia-obras-v2:'+encodeURIComponent(usuario)") &&
    publica.texto.includes('Nunca se hereda el estado'));
  comprobar('Eventos en vivo solo avisan el tipo, sin datos de usuarios',
    codigoServidor.includes("'data: {}'") ||
    codigoServidor.includes('data: {}'));
  comprobar('Obras archivadas al mismo largo que el cronograma',
    publica.texto.includes('#archivo-panel .arch-tabla{display:table;width:100%') &&
    publica.texto.includes('#cron-panel .cr-tabla{display:table;width:100%'));
  comprobar('Botones pequenos y coherentes en todo el ecosistema',
    publica.texto.includes('body .btn{min-height:32px!important;padding:5px 10px!important;font-size:12px!important') &&
    publica.texto.includes('#bitacora-panel .filters .btn,#bitacora-panel .bit-acciones .btn') &&
    publica.texto.includes('title="Eliminar definitivamente">Eliminar</button>') &&
    admin.texto.includes('body .btn,body .herr-btn{min-height:32px!important') &&
    cliente.texto.includes('body .download,body button{min-height:32px'));
  comprobar('Ningun boton alargado y separacion de 8px entre botones',
    publica.texto.includes('.bit-acc .btn,.arch-acc .btn{margin:0 8px 0 0!important}') &&
    publica.texto.includes('body .card .fotos{width:auto!important') &&
    publica.texto.includes('#bitacora-panel .filters>.btn,#bit-link-wrap{flex:0 1 auto!important}') &&
    admin.texto.includes('.acciones{display:flex!important;flex-wrap:wrap!important;gap:8px!important}') &&
    cliente.texto.includes('.guia-cliente-acciones button{flex:0 1 auto!important'));
  comprobar('Tema oscuro gris de la foto en las tres areas',
    publica.texto.includes('--vigia-superficie:#1c1c1e;--vigia-superficie2:#2c2c2e;--vigia-borde:#3a3a3c') &&
    admin.texto.includes('--superficie:#1c1c1e;--superficie2:#2c2c2e') &&
    cliente.texto.includes('--paper:#1c1c1e;--bg:#000000'));
  comprobar('Admin sin pantallazo: splash con estilo en el head y logo 76',
    admin.texto.indexOf('id="vigia-admin-splash-critico"') > 0 &&
    admin.texto.indexOf('id="vigia-admin-splash-critico"') < admin.texto.indexOf('<body') &&
    admin.texto.includes('width="76" height="76"'));
  comprobar('Admin boton moneda DOP USD EUR para las ofertas',
    admin.texto.includes('data-moneda-admin') &&
    admin.texto.includes('Moneda de las ofertas') &&
    admin.texto.includes('monedaOferta:monedaAdmin'));
  const fallos = resultados.filter((r) => !r.ok).length;
  console.log('\nResultado: ' + (resultados.length - fallos) + '/' +
    resultados.length + ' bien' + (fallos ? ', ' + fallos + ' FALLOS' : ''));
  if (fallos) console.log('Salida del servidor:\n' + salida.slice(-800));
  servidor.kill();
  try { fs.unlinkSync(datos); } catch (e) { /* ya no esta */ }
  process.exit(fallos ? 1 : 0);
}
principal().catch((e) => {
  console.error('FALLO general:', e.message);
  console.error(salida.slice(-800));
  servidor.kill();
  process.exit(1);
});
