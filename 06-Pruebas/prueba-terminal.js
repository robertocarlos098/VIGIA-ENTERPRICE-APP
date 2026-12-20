'use strict';
/* Prueba de terminal VIGIA: la lista completa en un solo comando.
   Levanta un Supabase simulado (Auth + Storage) y el servidor real, y
   comprueba: registro de ingenieros, inicio y cierre de sesion, foto y
   PDF en Supabase Storage, recuperacion, sincronizacion sin duplicar,
   comunicacion frontend/backend, permisos aislados, Ajustes sin saltos
   y conexion estable con Supabase (incluye un fallo 500 de Storage que
   el backend reintenta solo). Uso: node 06-Pruebas/prueba-terminal.js */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { crearServidor, AlmacenArchivo } = require('../01-Backend/server.js');

const resultados = [];
function ok(prueba, esperado) {
  resultados.push([prueba, esperado]);
  console.log('OK  ' + prueba.padEnd(34) + esperado);
}
function pedir(puerto, metodo, ruta, cuerpo, headers) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo == null ? null
      : (Buffer.isBuffer(cuerpo) ? cuerpo : JSON.stringify(cuerpo));
    const req = http.request({
      host: '127.0.0.1', port: puerto, path: ruta, method: metodo,
      headers: Object.assign(
        datos && !Buffer.isBuffer(cuerpo) ? { 'Content-Type': 'application/json' } : {},
        headers || {})
    }, (res) => {
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => {
        const buffer = Buffer.concat(partes);
        let json = null;
        try { json = JSON.parse(buffer.toString('utf8')); } catch (e) { /* binario/html */ }
        resolve({ status: res.statusCode, json, texto: buffer.toString('utf8'), buffer, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

/* ---------------- Supabase simulado: Auth + Storage ---------------- */
function crearSupabaseSimulado() {
  const usuarios = new Map();   // email -> {id,email,password,nombre}
  const tokens = new Map();     // token -> usuario
  const objetos = new Map();    // ruta -> {buffer, contentType}
  const buckets = new Set();
  const conteo = { signup: 0, login: 0, user: 0, logout: 0, subidas: 0, descargas: 0 };
  let secuencia = 0;
  let fallarPrimeraSubida = true;
  const servidor = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const buffer = Buffer.concat(partes);
      let cuerpo = {};
      try { cuerpo = JSON.parse(buffer.toString('utf8') || '{}'); } catch (e) { /* binario */ }
      const url = new URL(req.url, 'http://localhost');
      const ruta = url.pathname;
      const json = (status, datos) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(datos));
      };
      const nuevoToken = (usuario) => {
        secuencia += 1;
        const token = 'token-' + usuario.id + '-' + secuencia;
        tokens.set(token, usuario);
        return token;
      };
      if (ruta === '/auth/v1/signup' && req.method === 'POST') {
        conteo.signup += 1;
        if (usuarios.has(cuerpo.email)) return json(400, { msg: 'User already registered' });
        const usuario = {
          id: 'ing-' + (usuarios.size + 1), email: cuerpo.email,
          password: cuerpo.password,
          nombre: (cuerpo.data && cuerpo.data.full_name) || cuerpo.email
        };
        usuarios.set(usuario.email, usuario);
        return json(200, {
          access_token: nuevoToken(usuario), refresh_token: 'refresh-' + usuario.id,
          user: { id: usuario.id, email: usuario.email, user_metadata: { full_name: usuario.nombre } }
        });
      }
      if (ruta === '/auth/v1/token' && req.method === 'POST') {
        conteo.login += 1;
        const usuario = usuarios.get(cuerpo.email);
        if (!usuario || usuario.password !== cuerpo.password) {
          return json(400, { error: 'invalid_grant' });
        }
        return json(200, {
          access_token: nuevoToken(usuario), refresh_token: 'refresh-' + usuario.id,
          user: { id: usuario.id, email: usuario.email, user_metadata: { full_name: usuario.nombre } }
        });
      }
      if (ruta === '/auth/v1/user' && req.method === 'GET') {
        conteo.user += 1;
        const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        const usuario = tokens.get(token);
        if (!usuario) return json(401, { msg: 'invalid token' });
        return json(200, {
          id: usuario.id, email: usuario.email,
          user_metadata: { full_name: usuario.nombre }
        });
      }
      if (ruta === '/auth/v1/logout' && req.method === 'POST') {
        conteo.logout += 1;
        const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
        tokens.delete(token);
        res.writeHead(204); return res.end();
      }
      const esService = String(req.headers.authorization || '') === 'Bearer service-role-prueba';
      if (ruta === '/storage/v1/bucket' && req.method === 'POST') {
        if (!esService) return json(401, { message: 'service key requerida' });
        if (buckets.has(cuerpo.id)) return json(409, { message: 'Bucket already exists' });
        buckets.add(cuerpo.id);
        return json(200, { name: cuerpo.id });
      }
      const mObjeto = ruta.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
      if (mObjeto && req.method === 'POST') {
        if (!esService) return json(401, { message: 'service key requerida' });
        conteo.subidas += 1;
        if (fallarPrimeraSubida) {
          fallarPrimeraSubida = false;
          return json(500, { message: 'fallo temporal simulado' });
        }
        const clave = decodeURIComponent(mObjeto[1]) + '/' + decodeURIComponent(mObjeto[2]);
        objetos.set(clave, { buffer, contentType: req.headers['content-type'] || '' });
        return json(200, { Key: clave });
      }
      if (mObjeto && req.method === 'GET') {
        if (!esService) return json(401, { message: 'service key requerida' });
        conteo.descargas += 1;
        const clave = decodeURIComponent(mObjeto[1]) + '/' + decodeURIComponent(mObjeto[2]);
        const objeto = objetos.get(clave);
        if (!objeto) return json(404, { message: 'not found' });
        res.writeHead(200, { 'Content-Type': objeto.contentType });
        return res.end(objeto.buffer);
      }
      return json(404, { message: 'ruta simulada no encontrada: ' + ruta });
    });
  });
  return { servidor, usuarios, objetos, buckets, conteo };
}

const FOTO_BUFFER = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('foto-de-obra-vigia'), Buffer.from([0xff, 0xd9])
]);
const FOTO = 'data:image/jpeg;base64,' + FOTO_BUFFER.toString('base64');
const PDF_BUFFER = Buffer.from('%PDF-1.4\n% informe vigia\n%%EOF\n');
const PDF = 'data:application/pdf;base64,' + PDF_BUFFER.toString('base64');
const ACTA_BUFFER = Buffer.from('%PDF-1.4\n% acta bitacora\n%%EOF\n');
const ACTA = 'data:application/pdf;base64,' + ACTA_BUFFER.toString('base64');

function estadoConObra(id, nombre) {
  return {
    obras: [{
      id, name: nombre, code: id.toUpperCase(), zone: 'La Romana',
      coords: '18.4273, -68.9728', resp: 'Ing. Prueba', monto: '100000',
      avance: 25, estado: 'Activo', archivada: false,
      fotos: [{ id: 'f1', name: 'frente.jpg', fecha: '2026-12-19', src: FOTO }],
      evidencias: [{ id: 'e1', texto: 'Informe de losa', estado: 'Pendiente', fecha: '2026-12-19',
        adjunto: { nombre: 'informe.pdf', tipo: 'application/pdf', datos: PDF } }],
      notas: [], incidencias: [], equipos: [], herramientas: [], almacen: []
    }],
    lugares: [],
    entradas: [{ id: 'en1', fecha: '2026-12-19', tipo: 'ACTA', act: 'Acta firmada',
      resp: 'Ing. Prueba', obra: id, estado: 'Aprobado',
      adjunto: { nombre: 'acta.pdf', tipo: 'application/pdf', datos: ACTA } }]
  };
}

async function main() {
  const supa = crearSupabaseSimulado();
  await new Promise((r) => supa.servidor.listen(0, '127.0.0.1', r));
  const puertoSupa = supa.servidor.address().port;
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-terminal-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'http://127.0.0.1:' + puertoSupa,
      SUPABASE_ANON_KEY: 'anon-prueba',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-prueba',
      SUPABASE_STORAGE_BUCKET: 'vigia-archivos',
      RESPALDO_AUTOMATICO: 'false'
    },
    almacen
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const anon = { apikey: 'anon-prueba' };
  async function registrar(email, nombre) {
    const r = await pedir(puertoSupa, 'POST', '/auth/v1/signup',
      { email, password: 'clave-ingeniero-1', data: { full_name: nombre } }, anon);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    return r.json;
  }
  async function entrar(email) {
    const r = await pedir(puertoSupa, 'POST', '/auth/v1/token?grant_type=password',
      { email, password: 'clave-ingeniero-1' }, anon);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    return r.json.access_token;
  }
  const sesionDe = (token) => ({ Authorization: 'Bearer ' + token });
  async function listarAdmin(coleccion, tokenAdmin) {
    const r = await pedir(puerto, 'POST', '/api/admin/acciones',
      { action: 'records.list', collection: coleccion, limit: 100 }, sesionDe(tokenAdmin));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    return r.json.records;
  }
  try {
    /* Registro + inicio de sesion de ingenieros (Supabase Auth) */
    const registro1 = await registrar('ing1@ejemplo.com', 'Ingeniero Uno');
    assert.ok(registro1.user.id && registro1.access_token);
    ok('Registro de ingenieros', 'Correcto');
    const token1 = await entrar('ing1@ejemplo.com');
    let r = await pedir(puerto, 'GET', '/api/estado', null, sesionDe(token1));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.estado, null);
    ok('Inicio de sesion', 'Correcto');

    /* Comunicacion frontend/backend */
    r = await pedir(puerto, 'GET', '/api/salud');
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.ok, true);
    r = await pedir(puerto, 'GET', '/');
    assert.strictEqual(r.status, 200); assert.ok(r.texto.includes('VIGIA'));
    r = await pedir(puerto, 'GET', '/privada');
    assert.strictEqual(r.status, 200);
    r = await pedir(puerto, 'GET', '/03-Compartido/01-configuracion.js');
    assert.strictEqual(r.status, 200); assert.ok(r.texto.includes('supabaseUrl'));
    ok('Comunicacion frontend/backend', 'Sin errores');

    /* Subida de foto y PDF: salen del estado a Supabase Storage */
    r = await pedir(puerto, 'PUT', '/api/estado', estadoConObra('obra-1', 'Torre Uno'),
      Object.assign({ 'X-Vigia-Version': '0' }, sesionDe(token1)));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.archivosExtraidos, 3);
    assert.ok(supa.buckets.has('vigia-archivos'), 'bucket creado');
    const rutas = Array.from(supa.objetos.keys());
    assert.strictEqual(rutas.length, 3, rutas.join(','));
    assert.ok(rutas.some((x) => x.endsWith('.jpg')), 'foto en Storage');
    assert.strictEqual(rutas.filter((x) => x.endsWith('.pdf')).length, 2, 'PDF en Storage');
    assert.ok(rutas.every((x) => x.startsWith('vigia-archivos/ing-1/')), 'ruta por propietario');
    ok('Subida de fotografias', 'Supabase Storage');
    ok('Subida de PDF', 'Supabase Storage');

    /* Estado sin base64 + recuperacion de archivos */
    r = await pedir(puerto, 'GET', '/api/estado', null, sesionDe(token1));
    assert.strictEqual(r.status, 200);
    const estado1 = r.json.estado;
    const version1 = r.json.version;
    assert.ok(!JSON.stringify(estado1).includes('base64'), 'estado sin base64');
    const urlFoto = estado1.obras[0].fotos[0].src;
    const urlPdf = estado1.obras[0].evidencias[0].adjunto.datos;
    assert.ok(/^\/api\/fotos\/f[a-f0-9]{36}$/.test(urlFoto), urlFoto);
    assert.ok(/^\/api\/archivos\/f[a-f0-9]{36}$/.test(urlPdf), urlPdf);
    const foto = await pedir(puerto, 'GET', urlFoto);
    assert.strictEqual(foto.status, 200);
    assert.ok(foto.buffer.equals(FOTO_BUFFER), 'foto recuperada igual');
    assert.ok(String(foto.headers['content-type']).includes('image/jpeg'));
    const pdf = await pedir(puerto, 'GET', urlPdf);
    assert.strictEqual(pdf.status, 200);
    assert.ok(pdf.buffer.equals(PDF_BUFFER), 'PDF recuperado igual');
    assert.ok(String(pdf.headers['content-type']).includes('application/pdf'));
    ok('Recuperacion de archivos', 'Correcta');

    /* Admin: sesion, conteos antes de resincronizar */
    r = await pedir(puerto, 'POST', '/api/admin/login',
      { usuario: 'admin', contrasena: 'clave-admin-prueba' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const tokenAdmin = r.json.token;
    const proyectosAntes = (await listarAdmin('nexgile_projects', tokenAdmin)).length;
    const documentosAntes = (await listarAdmin('nexgile_documents', tokenAdmin)).length;
    const objetosAntes = supa.objetos.size;
    assert.strictEqual(proyectosAntes, 1);

    /* Sincronizacion repetida: mismo estado otra vez, sin duplicar */
    r = await pedir(puerto, 'PUT', '/api/estado', estado1,
      Object.assign({ 'X-Vigia-Version': String(version1) }, sesionDe(token1)));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const subidaRepetida = await pedir(puerto, 'POST', '/api/archivos',
      { clave: 'obra:obra-1:foto:f1', obraId: 'obra-1', nombre: 'frente.jpg', datos: FOTO },
      sesionDe(token1));
    assert.strictEqual(subidaRepetida.status, 201, JSON.stringify(subidaRepetida.json));
    assert.strictEqual(subidaRepetida.json.url, urlFoto, 'misma URL idempotente');
    assert.strictEqual(subidaRepetida.json.almacenamiento, 'supabase-storage');
    assert.strictEqual((await listarAdmin('nexgile_projects', tokenAdmin)).length, proyectosAntes);
    assert.strictEqual((await listarAdmin('nexgile_documents', tokenAdmin)).length, documentosAntes);
    assert.strictEqual(supa.objetos.size, objetosAntes, 'Storage sin duplicados');
    ok('Sincronizacion', 'Sin duplicaciones');

    /* Permisos entre usuarios: el segundo ingeniero no ve al primero */
    await registrar('ing2@ejemplo.com', 'Ingeniero Dos');
    const token2 = await entrar('ing2@ejemplo.com');
    r = await pedir(puerto, 'GET', '/api/estado', null, sesionDe(token2));
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.estado, null, 'sin obras ajenas');
    r = await pedir(puerto, 'PUT', '/api/estado', estadoConObra('obra-2', 'Torre Dos'),
      Object.assign({ 'X-Vigia-Version': '0' }, sesionDe(token2)));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const estadoIng1 = (await pedir(puerto, 'GET', '/api/estado', null, sesionDe(token1))).json.estado;
    const estadoIng2 = (await pedir(puerto, 'GET', '/api/estado', null, sesionDe(token2))).json.estado;
    assert.deepStrictEqual(estadoIng1.obras.map((o) => o.id), ['obra-1']);
    assert.deepStrictEqual(estadoIng2.obras.map((o) => o.id), ['obra-2']);
    r = await pedir(puerto, 'GET', '/api/estado');
    assert.strictEqual(r.status, 401, 'sin sesion no entra');
    ok('Permisos entre usuarios', 'Aislados');

    /* Ajustes sin saltos: sin recarga ni scroll programado en la publica */
    const publica = fs.readFileSync(
      path.join(__dirname, '..', '02-Frontend', '01-Publica', 'index.html'), 'utf8');
    assert.ok(!publica.includes('window.location.reload'), 'Ajustes no recarga');
    const zonaAjustes = publica.slice(publica.indexOf('pf-reiniciar') - 200,
      publica.indexOf('pf-reiniciar') + 1200);
    assert.ok(!zonaAjustes.includes('scrollIntoView'), 'Ajustes no salta');
    assert.ok(!zonaAjustes.includes('location.reload'), 'Ajustes no recarga al restaurar');
    assert.ok(publica.includes('Valores de fábrica restaurados'));
    assert.ok(publica.includes('data-bit="eliminar"'), 'eliminar en bitacora');
    ok('Navegacion de Ajustes', 'Sin saltos');

    /* Conexion con Supabase estable: salud + reintento tras el 500 */
    r = await pedir(puerto, 'GET', '/api/admin/salud', null, sesionDe(tokenAdmin));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.supabaseConfigurado, true);
    assert.strictEqual(r.json.supabaseStorageConfigurado, true);
    assert.strictEqual(r.json.supabaseStorageBucket, 'vigia-archivos');
    assert.ok(supa.conteo.subidas > supa.objetos.size, 'reintento tras fallo temporal');
    assert.ok(supa.conteo.user >= 2 && supa.conteo.descargas >= 2, JSON.stringify(supa.conteo));
    ok('Conexion con Supabase', 'Estable');

    /* Cierre de sesion: ingeniero y admin quedan fuera */
    const tokenTemporal = await entrar('ing1@ejemplo.com');
    r = await pedir(puertoSupa, 'POST', '/auth/v1/logout', {}, sesionDe(tokenTemporal));
    assert.strictEqual(r.status, 204);
    r = await pedir(puerto, 'GET', '/api/estado', null, sesionDe(tokenTemporal));
    assert.strictEqual(r.status, 401, 'token cerrado no entra');
    r = await pedir(puerto, 'POST', '/api/admin/cerrar-sesion', {}, sesionDe(tokenAdmin));
    assert.strictEqual(r.status, 200); assert.strictEqual(r.json.cerrada, true);
    r = await pedir(puerto, 'GET', '/api/admin/sesion', null, sesionDe(tokenAdmin));
    assert.strictEqual(r.status, 401, 'sesion admin revocada');
    ok('Cierre de sesion', 'Correcto');

    console.log('\nVIGIA supero las ' + resultados.length + ' pruebas de terminal.');
  } finally {
    servidor.close();
    supa.servidor.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error('\nFALLO:', e.message); process.exit(1); });
