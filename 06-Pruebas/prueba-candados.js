'use strict';
/* Tres candados de datos 3.1.5.7.0i:
   1) descargar antes de subir (base declarada),
   2) reduccion solo confirmada cuando el usuario borro,
   3) historial restaurable por cliente en el admin.
   Tambien: la app vieja sin cabeceras nuevas sigue guardando igual. */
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
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers || {})
    }, (res) => {
      let texto = '';
      res.on('data', (c) => { texto += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(texto); } catch (e) { /* texto */ }
        resolve({ status: res.statusCode, json, texto });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}
function obra(id, nombre, fotos) {
  return {
    id, name: nombre, zone: 'La Romana', coords: '18.4273, -68.9728',
    monto: '100000', avance: 10, estado: 'Activo', archivada: false,
    fotos: fotos || [], evidencias: [], notas: [], incidencias: [],
    equipos: [], herramientas: [], almacen: [], seguridad: []
  };
}

async function main() {
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-candados-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
      VIGIA_REGISTRO_ABIERTO: 'true', RESPALDO_AUTOMATICO: 'false'
    },
    almacen,
    validarToken: async (token) => {
      if (token === 'token-cliente') {
        return { id: 'usuario-candados', email: 'cliente@ejemplo.com', nombre: 'Cliente' };
      }
      const e = new Error('sesion no valida'); e.status = 401; throw e;
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const sesion = { Authorization: 'Bearer token-cliente' };
  const admin = { 'X-Admin-Key': 'clave-admin-prueba' };
  const app = { 'X-Vigia-App': '3.1.5.7.0i' };
  const completo = {
    esquema: 2,
    obras: [
      obra('obra-1', 'Obra Uno', [{ id: 'f1', name: 'frente.jpg', src: '/api/fotos/f' + 'a'.repeat(36) }]),
      obra('obra-2', 'Obra Dos', [])
    ],
    entradas: [{ id: 'en1', obra: 'obra-1', fecha: '2026-12-21', tipo: 'ACTA', act: 'Inspeccion' }],
    lugares: [{ id: 'l1', nombre: 'La Romana', tipo: 'Ciudad' }]
  };
  const reducido = {
    esquema: 2,
    obras: [obra('obra-1', 'Obra Uno', [{ id: 'f1', name: 'frente.jpg', src: '/api/fotos/f' + 'a'.repeat(36) }])],
    entradas: [], lugares: []
  };
  try {
    /* Primera subida con base 0: pasa y queda version 1. */
    let r = await pedir(puerto, 'PUT', '/api/estado', completo,
      Object.assign({}, sesion, app, { 'X-Vigia-Version': '0', 'X-Vigia-Base': '0' }));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.version, 1);

    /* Candado 1: base vieja (no descargo) no sube nada. */
    r = await pedir(puerto, 'PUT', '/api/estado', completo,
      Object.assign({}, sesion, app, { 'X-Vigia-Version': '1', 'X-Vigia-Base': '0' }));
    assert.strictEqual(r.status, 409, 'base incorrecta debe dar 409');
    assert.ok(String(r.json.error).includes('descargar'), r.json.error);

    /* Candado 2: reduccion sin confirmacion no encoge la nube. */
    r = await pedir(puerto, 'PUT', '/api/estado', reducido,
      Object.assign({}, sesion, app, { 'X-Vigia-Version': '1', 'X-Vigia-Base': '1' }));
    assert.strictEqual(r.status, 409, 'reduccion sin confirmar debe dar 409');
    assert.ok(String(r.json.error).includes('menos'), r.json.error);
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.json.version, 1);
    assert.strictEqual(r.json.estado.obras.length, 2, 'las 2 obras siguen en el servidor');

    /* Reduccion confirmada (el usuario borro en su equipo): pasa. */
    r = await pedir(puerto, 'PUT', '/api/estado', reducido,
      Object.assign({}, sesion, app, {
        'X-Vigia-Version': '1', 'X-Vigia-Base': '1',
        'X-Vigia-Reduccion': 'confirmada'
      }));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.version, 2);

    /* Candado 3: el admin ve el historial y restaura la version 1. */
    r = await pedir(puerto, 'GET',
      '/api/admin/historial?email=' + encodeURIComponent('cliente@ejemplo.com'),
      null, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.actual.version, 2);
    assert.strictEqual(r.json.actual.conteo.obras, 1);
    assert.strictEqual(r.json.historial.length, 1);
    assert.strictEqual(r.json.historial[0].version, 1);
    assert.strictEqual(r.json.historial[0].conteo.obras, 2);
    assert.strictEqual(r.json.historial[0].conteo.entradas, 1);
    assert.strictEqual(r.json.historial[0].conteo.fotos, 1);
    const idHistorial = r.json.historial[0].id;

    r = await pedir(puerto, 'POST', '/api/admin/historial/restaurar',
      { email: 'cliente@ejemplo.com', id: idHistorial }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.version, 3);
    assert.strictEqual(r.json.conteo.obras, 2);
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.json.version, 3);
    assert.strictEqual(r.json.estado.obras.length, 2, 'restaurado: vuelven las 2 obras');

    /* El vacio sigue bloqueado aunque venga reduccion confirmada. */
    r = await pedir(puerto, 'PUT', '/api/estado',
      { esquema: 2, obras: [], entradas: [], lugares: [] },
      Object.assign({}, sesion, app, {
        'X-Vigia-Version': '3', 'X-Vigia-Base': '3',
        'X-Vigia-Reduccion': 'confirmada'
      }));
    assert.strictEqual(r.status, 409, 'vacio sin borrado total confirmado debe dar 409');

    /* App vieja sin cabeceras nuevas: guarda igual que antes. */
    r = await pedir(puerto, 'PUT', '/api/estado', completo,
      Object.assign({}, sesion, { 'X-Vigia-Version': '3' }));
    assert.strictEqual(r.status, 200, 'app vieja sigue guardando: ' + JSON.stringify(r.json));
    assert.strictEqual(r.json.version, 4);

    console.log('OK candados: base antes de subir, reduccion confirmada, historial restaurable y app vieja compatible.');
  } finally {
    await new Promise((r) => servidor.close(r));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
