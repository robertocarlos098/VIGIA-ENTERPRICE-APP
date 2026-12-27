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
  comprobar('Version del backend 4.12.80UI', salud.cuerpo.version === '4.12.80UI');

  const publica = await pedir('/');
  comprobar('GET / publica ingenieros', publica.estado === 200 &&
    publica.texto.includes("VERSION_APP='4.12.80UI'"));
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

  const manifest = await pedir('/03-Compartido/manifest.webmanifest');
  comprobar('Manifest de instalacion', manifest.estado === 200 &&
    manifest.cuerpo.short_name === 'VIGIA' &&
    Array.isArray(manifest.cuerpo.icons) && manifest.cuerpo.icons.length === 3);
  const sw = await pedir('/service-worker.js');
  comprobar('Service worker versionado sin cache de /api', sw.estado === 200 &&
    sw.texto.includes('4.12.80UI') && sw.texto.includes("startsWith('/api/')"));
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
    version.cuerpo.versionPublica === '4.12.80UI' &&
    version.cuerpo.versionAdmin === '4.12.80UI');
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
