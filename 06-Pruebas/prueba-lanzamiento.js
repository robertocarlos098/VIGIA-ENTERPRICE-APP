'use strict';
/* Prueba de lanzamiento: version Basica gratis con limites, un solo mes
   gratis con funciones extras, al vencer baja a Basica sin perder obras,
   salud publica reducida, CORS cerrado, webhook PayPal live sin verificar
   rechazado y respaldo descargable. */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const { crearServidor, AlmacenArchivo, sumarUnMes } = require('../01-Backend/server.js');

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
        resolve({ status: res.statusCode, json, texto, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}
function idCliente(usuarioId) {
  return 'CL-' + crypto.createHash('sha256').update(usuarioId).digest('hex')
    .slice(0, 12).toUpperCase();
}

async function main() {
  assert.strictEqual(sumarUnMes('2026-12-19'), '2027-01-19');
  assert.strictEqual(sumarUnMes('2027-01-31'), '2027-02-28');
  assert.strictEqual(sumarUnMes('2028-01-31'), '2028-02-29');

  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-lanzamiento-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  /* Cliente viejo con el ano gratis anterior: su mes real ya vencio. */
  await almacen.upsertRecord('nexgile_clients', idCliente('usuario-vencido'), {
    id: idCliente('usuario-vencido'), name: 'Vencido', email: 'vencido@ejemplo.com',
    plan: 'Básico', start: '2026-01-01', expiry: '2027-01-01', status: 'Activo'
  }, 'publica');

  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
      PAYPAL_CLIENT_ID: 'client-id-prueba', PAYPAL_CLIENT_SECRET: 'secret-prueba',
      PAYPAL_MODE: 'live', VIGIA_REGISTRO_ABIERTO: 'false',
      RESPALDO_AUTOMATICO: 'false'
    },
    almacen,
    validarToken: async (token) => {
      if (token === 'token-nuevo') {
        return { id: 'usuario-nuevo', email: 'nuevo@ejemplo.com', nombre: 'Nuevo' };
      }
      if (token === 'token-vencido') {
        return { id: 'usuario-vencido', email: 'vencido@ejemplo.com', nombre: 'Vencido' };
      }
      const e = new Error('sesion no valida'); e.status = 401; throw e;
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const admin = { 'X-Admin-Key': 'clave-admin-prueba' };
  const estadoVacio = { obras: [], entradas: [], lugares: [] };
  try {
    let r = await pedir(puerto, 'GET', '/api/salud');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.baseDatos, undefined);
    r = await pedir(puerto, 'GET', '/api/admin/salud', null, admin);
    assert.strictEqual(r.json.registroAbierto, false);
    r = await pedir(puerto, 'GET', '/02-Frontend/03-Compartido/01-configuracion.js');
    assert.ok(r.texto.includes('"registroAbierto":false'), r.texto);

    r = await pedir(puerto, 'OPTIONS', '/api/estado', null,
      { Origin: 'https://sitio-ajeno.example' });
    assert.strictEqual(r.headers['access-control-allow-origin'], undefined);
    r = await pedir(puerto, 'OPTIONS', '/api/estado', null,
      { Origin: 'http://localhost:5500' });
    assert.strictEqual(r.headers['access-control-allow-origin'], 'http://localhost:5500');

    /* Cliente nuevo: entra en su unico mes gratis. */
    const hoy = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10); /* fecha RD */
    r = await pedir(puerto, 'PUT', '/api/estado', estadoVacio,
      { Authorization: 'Bearer token-nuevo', 'X-Vigia-Version': '0' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.acceso.enPrueba, true);
    assert.strictEqual(r.json.acceso.nivel, 'profesional');
    assert.strictEqual(r.json.acceso.limites.extras, true);
    assert.strictEqual(r.json.acceso.pruebaHasta, sumarUnMes(hoy));
    const clienteNuevo = await almacen.getRecord('nexgile_clients', idCliente('usuario-nuevo'));
    assert.strictEqual(clienteNuevo.value.plan, 'Profesional · mes gratis');
    assert.strictEqual(clienteNuevo.value.expiry, sumarUnMes(hoy));

    /* Borrar su ficha no le regala otro mes. */
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.delete', collection: 'nexgile_clients',
      id: idCliente('usuario-nuevo')
    }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    r = await pedir(puerto, 'PUT', '/api/estado', estadoVacio,
      { Authorization: 'Bearer token-nuevo', 'X-Vigia-Version': '1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.acceso.pruebaHasta, sumarUnMes(hoy));

    /* La coleccion del mes gratis no se toca desde el panel. */
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.list', args: { collection: 'nexgile_pruebas', limit: 10 }
    }, admin);
    assert.strictEqual(r.status, 400);

    /* Cliente vencido: baja a Basica gratis, conserva y guarda dentro
       del limite; crecer por encima exige pagar los extras. */
    r = await pedir(puerto, 'GET', '/api/estado', null,
      { Authorization: 'Bearer token-vencido' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.acceso.vencido, true);
    assert.strictEqual(r.json.acceso.nivel, 'basico');
    assert.strictEqual(r.json.acceso.permitido, true);
    assert.strictEqual(r.json.acceso.limites.obras, 3);
    assert.strictEqual(r.json.acceso.limites.fotos, 100);
    assert.strictEqual(r.json.acceso.limites.extras, false);
    assert.strictEqual(r.json.acceso.vencimiento, '2026-02-01');
    assert.strictEqual(r.json.acceso.tipoVencimiento, 'prueba');
    r = await pedir(puerto, 'GET', '/api/pagos/config', null,
      { Authorization: 'Bearer token-vencido' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.acceso.vencido, true);
    assert.strictEqual(r.json.acceso.tipoVencimiento, 'prueba');
    const avanzado = r.json.planes.find((x) => x.id === 'empresa');
    assert.strictEqual(avanzado.nombre, 'Empresarial');
    assert.strictEqual(avanzado.precioVisibleRD, 3000);
    assert.strictEqual(avanzado.dias, 30);
    const tresObras = { obras: [1, 2, 3, 4].map((n) => ({
      id: 'O' + n, name: 'Obra ' + n, fotos: []
    })), entradas: [], lugares: [] };
    r = await pedir(puerto, 'PUT', '/api/estado', tresObras,
      { Authorization: 'Bearer token-vencido', 'X-Vigia-Version': '0' });
    assert.strictEqual(r.status, 402, JSON.stringify(r.json));
    assert.ok(r.json.error.includes('Básica gratis'));
    const dosObras = { obras: [1, 2, 3].map((n) => ({
      id: 'O' + n, name: 'Obra ' + n, fotos: []
    })), entradas: [], lugares: [] };
    r = await pedir(puerto, 'PUT', '/api/estado', dosObras,
      { Authorization: 'Bearer token-vencido', 'X-Vigia-Version': '0' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const muchasFotos = { obras: [{ id: 'O1', name: 'Obra 1',
      fotos: Array.from({ length: 101 }, (_, i) => ({ id: 'F' + i, src: '/api/fotos/f' + 'a'.repeat(36) }))
    }], entradas: [], lugares: [] };
    r = await pedir(puerto, 'PUT', '/api/estado', muchasFotos,
      { Authorization: 'Bearer token-vencido', 'X-Vigia-Version': '1' });
    assert.strictEqual(r.status, 402, JSON.stringify(r.json));
    assert.ok(r.json.error.includes('100'));
    /* La Basica no se vende: solo Profesional y Avanzado. */
    r = await pedir(puerto, 'POST', '/api/pagos/paypal/crear-orden',
      { plan: 'basico' }, { Authorization: 'Bearer token-vencido' });
    assert.strictEqual(r.status, 400, JSON.stringify(r.json));

    /* Webhook live sin PAYPAL_WEBHOOK_ID: rechazado. */
    r = await pedir(puerto, 'POST', '/api/pagos/paypal/webhook',
      { id: 'EV-1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: {} });
    assert.strictEqual(r.status, 401);

    /* Respaldo: crear, listar y descargar solo con sesion admin. */
    r = await pedir(puerto, 'GET', '/api/admin/respaldo');
    assert.strictEqual(r.status, 401);
    r = await pedir(puerto, 'POST', '/api/admin/respaldo', {}, admin);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.respaldo.resumen.registros >= 1);
    r = await pedir(puerto, 'GET', '/api/admin/respaldos', null, admin);
    assert.strictEqual(r.json.respaldos.length, 1);
    assert.strictEqual(r.json.respaldos[0].datosGzipBase64, undefined);
    r = await pedir(puerto, 'GET', '/api/admin/respaldo', null, admin);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.formato, 'vigia-respaldo-1');
    assert.ok(Array.isArray(r.json.records.nexgile_clients));
    assert.strictEqual(r.json.records.nexgile_respaldos, undefined);

    console.log('OK: basica gratis con limites, mes gratis con extras, salud, CORS, webhook live y respaldo.');
  } finally {
    servidor.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
