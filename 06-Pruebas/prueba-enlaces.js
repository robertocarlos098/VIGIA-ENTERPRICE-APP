'use strict';
/* Enlace de solo lectura para el cliente: crear, ver, revocar.
   La pagina no debe mostrar montos ni datos internos. */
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
        try { json = JSON.parse(texto); } catch (e) { /* pagina html */ }
        resolve({ status: res.statusCode, json, texto });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

async function main() {
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-enlaces-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
      RESPALDO_AUTOMATICO: 'false', PUBLIC_BASE_URL: 'https://vigia.example.com'
    },
    almacen,
    validarToken: async (token) => {
      if (token !== 'token-cliente') {
        const e = new Error('sesion no valida'); e.status = 401; throw e;
      }
      return { id: 'usuario-1', email: 'cliente@ejemplo.com', nombre: 'Cliente Prueba' };
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const sesion = { Authorization: 'Bearer token-cliente' };
  try {
    const estado = {
      obras: [{
        id: 'obra-1', name: 'Torre Enlace', code: 'TE01', zone: 'La Romana',
        resp: 'Ing. Interno', monto: '987654', avance: 45, estado: 'Activo',
        archivada: false, cronoEntrega: '2027-03-01', fotos: [],
        ensayos: [{ id: 'n1', tipo: 'Resistencia a compresión del concreto (kg/cm²)',
          muestra: 'C-1', valor: 240, cumple: true, fecha: '2026-12-19',
          responsable: 'Lab Interno' }],
        vencimientos: []
      }, {
        id: 'obra-2', name: 'Casa Juan', code: 'CJ01', cliente: 'Juan Perez Garcia',
        zone: 'La Romana', avance: 20, estado: 'Activo', archivada: false,
        fotos: [], vencimientos: []
      }, {
        id: 'obra-3', name: 'Local Juan', code: 'LJ01', cliente: 'Juan Perez Garcia',
        zone: 'La Romana', avance: 60, estado: 'Activo', archivada: false,
        fotos: [], vencimientos: []
      }, {
        id: 'obra-4', name: 'Edificio Maria', code: 'EM01', cliente: 'Maria',
        zone: 'La Romana', avance: 10, estado: 'Activo', archivada: false,
        fotos: [], vencimientos: []
      }],
      entradas: [{
        id: 'b1', fecha: '2026-12-19T10:00:00.000Z', tipo: 'ACTIVIDAD',
        clase: 'Obra', act: 'Vaciado de losa nivel 2', resp: 'Ing. Interno',
        obra: 'obra-1', estado: 'Pendiente', refiere: null, adjunto: null
      }]
    };
    let r = await pedir(puerto, 'PUT', '/api/estado', estado,
      Object.assign({ 'X-Vigia-Version': '0' }, sesion));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));

    r = await pedir(puerto, 'POST', '/api/enlaces', { obraId: 'obra-1', dias: 30 });
    assert.strictEqual(r.status, 401, 'sin sesion no crea enlaces');

    r = await pedir(puerto, 'POST', '/api/enlaces', { obraId: 'no-existe' }, sesion);
    assert.strictEqual(r.status, 404, 'obra inexistente');

    r = await pedir(puerto, 'POST', '/api/enlaces', { obraId: 'obra-1', dias: 30 }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.url.includes('/cliente/'), 'url del cliente');
    const rutaCliente = new URL(r.json.url).pathname;
    const enlaceId = r.json.id;

    /* 3.1.5.8.0F: el enlace abre el portal del cliente (04-Cliente),
       que carga la obra por /api/cliente/<codigo>. */
    r = await pedir(puerto, 'GET', rutaCliente);
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('Portal del cliente'), 'abre el portal del cliente');
    assert.ok(!r.texto.includes('987654'), 'no muestra el monto');
    const segmentoCliente = rutaCliente.split('/').pop();
    r = await pedir(puerto, 'GET', '/api/cliente/' + segmentoCliente);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.obra.nombre, 'Torre Enlace', 'muestra la obra');
    assert.strictEqual(r.json.obra.avance, 45, 'muestra el avance');
    assert.ok(JSON.stringify(r.json.bitacora).includes('Vaciado de losa nivel 2'),
      'muestra la bitacora');
    assert.ok(JSON.stringify(r.json).includes('Cumple'), 'muestra ensayos');
    assert.ok(!JSON.stringify(r.json).includes('987654'), 'api sin el monto');
    assert.ok(!JSON.stringify(r.json).includes('Lab Interno'),
      'no muestra responsables internos');

    r = await pedir(puerto, 'GET', '/api/enlaces?obraId=obra-1', null, sesion);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.enlaces.length, 1);
    assert.strictEqual(r.json.enlaces[0].vigente, true);
    assert.ok(!JSON.stringify(r.json).includes('token'), 'la lista no expone el token');

    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'auto', automatico: true }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.url.startsWith('https://vigia.example.com/cliente/'),
      'el link usa PUBLIC_BASE_URL');
    const rutaAuto = new URL(r.json.url).pathname;
    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'auto', automatico: true }, sesion);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.existente, true, 'otro aparato no revoca el link');
    r = await pedir(puerto, 'GET', rutaAuto);
    assert.strictEqual(r.status, 200, 'el link automatico sigue vigente');
    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'auto', automatico: true, renovar: true }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.notStrictEqual(new URL(r.json.url).pathname, rutaAuto);
    r = await pedir(puerto, 'GET', rutaAuto);
    assert.strictEqual(r.status, 410, 'solo renovar expresamente revoca el anterior');

    r = await pedir(puerto, 'DELETE', '/api/enlaces', { id: enlaceId }, sesion);
    assert.strictEqual(r.status, 200);
    r = await pedir(puerto, 'GET', rutaCliente);
    assert.strictEqual(r.status, 410, 'revocado deja de abrir');
    assert.ok(r.texto.includes('ya no está disponible'));

    /* 3.11.553UI: link por cliente con nombre corto. Juan tiene 2
       obras y solo ve esas; la de Maria no aparece ni pidiendola. */
    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'cliente', nombreCliente: 'Juan Perez Garcia' }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.url.includes('/cliente/juan-perez--'),
      'nombre corto en el link: ' + r.json.url);
    const segmentoJuan = new URL(r.json.url).pathname.split('/').pop();
    r = await pedir(puerto, 'GET', '/api/cliente/' + segmentoJuan);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.cliente.nombre, 'Juan Perez Garcia');
    assert.deepStrictEqual(r.json.obras.map((o) => o.nombre).sort(),
      ['Casa Juan', 'Local Juan'], 'solo las obras de Juan');
    assert.ok(!JSON.stringify(r.json).includes('Edificio Maria'),
      'no ve la obra de Maria');
    r = await pedir(puerto, 'GET',
      '/api/cliente/' + segmentoJuan + '?obra=obra-4');
    assert.notStrictEqual(r.status, 200, 'no abre la obra de Maria');
    /* 3.11.553UI: el link no vence en 24 horas ni en 30 dias.
       Aunque se pida dias:1, nace sin vencimiento practico, y un
       link viejo con la fecha ya pasada sigue abriendo mientras
       la obra avance. Solo revocar lo cierra. */
    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'cliente', nombreCliente: 'Maria', dias: 1 }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(new Date(r.json.expiraEn).getTime() >
      Date.now() + 9 * 365 * 86400000,
      'sin vencimiento corto: ' + r.json.expiraEn);
    Object.values(almacen.datos.enlaces).forEach((e) => {
      e.expiraEn = '2020-01-01T00:00:00.000Z';
    });
    r = await pedir(puerto, 'GET', '/api/cliente/' + segmentoJuan);
    assert.strictEqual(r.status, 200,
      'link con fecha vencida sigue vivo mientras la obra avance');
    assert.deepStrictEqual(r.json.obras.map((o) => o.nombre).sort(),
      ['Casa Juan', 'Local Juan']);

    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'cliente', nombreCliente: 'Pedro' }, sesion);
    assert.strictEqual(r.status, 404, 'cliente sin obras no crea link');

    r = await pedir(puerto, 'GET', '/cliente/tokeninventado1234567890');
    assert.strictEqual(r.status, 410, 'token inventado no abre');

    console.log('prueba-enlaces: OK');
  } finally {
    servidor.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
