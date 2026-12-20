'use strict';
/* Prueba del cobro por transferencia bancaria:
   admin pone bancos y precios -> cliente reporta con comprobante ->
   queda pendiente sin activar -> admin aprueba -> plan activo ->
   aprobar otra vez no suma dias -> rechazo no activa.
   Ejecutar: node 06-Pruebas/prueba-pagos-banco.js */
const assert = require('assert');
const http = require('http');
const { crearServidor } = require('../01-Backend/server.js');

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function almacenMemoria() {
  const records = new Map(); const fotos = new Map();
  const clave = (c, id) => c + '|' + id;
  return {
    tipo: 'memoria',
    async listRecords(c, limite) {
      return [...records.values()].filter((r) => r.collection === c).slice(0, limite || 1000);
    },
    async getRecord(c, id) { return records.get(clave(c, id)) || null; },
    async upsertRecord(c, id, value, origen) {
      const r = { collection: c, id, value, origen, updated_at: new Date().toISOString() };
      records.set(clave(c, id), r); return r;
    },
    async deleteRecord(c, id) {
      const r = records.get(clave(c, id)) || null;
      records.delete(clave(c, id)); return r;
    },
    async putFoto(f) { fotos.set(f.id, f); return f; },
    async getFoto(id) { return fotos.get(id) || null; }
  };
}

async function main() {
  const env = {
    ADMIN_API_KEY: 'clave-prueba', ADMIN_SESSION_SECRET: 'secreto-prueba',
    VIGIA_FOTO_SECRET: 'foto-prueba'
  };
  const validarToken = async (token) => {
    if (token === 'token-cliente') return { id: 'u-cliente', email: 'cliente@ejemplo.do', nombre: 'Cliente Prueba' };
    if (token === 'token-otro') return { id: 'u-otro', email: 'otro@ejemplo.do', nombre: 'Otro' };
    return null;
  };
  const servidor = crearServidor({ env, almacen: almacenMemoria(), validarToken });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const pedir = (ruta, opciones) => new Promise((resolve, reject) => {
    const o = opciones || {};
    const datos = o.body == null ? null : o.body;
    const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta,
      method: o.method || 'GET', headers: o.headers || {} }, (res) => {
      let crudo = '';
      res.on('data', (c) => { crudo += c; });
      res.on('end', () => {
        let json = {};
        try { json = JSON.parse(crudo); } catch (e) { /* sin json */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
  const admin = { 'Content-Type': 'application/json', 'X-Admin-Key': 'clave-prueba' };
  const cliente = { 'Content-Type': 'application/json', Authorization: 'Bearer token-cliente' };
  const otro = { 'Content-Type': 'application/json', Authorization: 'Bearer token-otro' };
  try {
    // Sin bancos configurados no se puede reportar.
    let r = await pedir('/api/pagos/transferencia/reportar', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ plan: 'empresa', referencia: 'REF-1' })
    });
    assert.strictEqual(r.status, 503, 'sin bancos debe dar 503');

    // El admin pone precios y sus cuentas desde Configuracion > Cobro.
    r = await pedir('/api/admin/acciones', {
      method: 'POST', headers: admin,
      body: JSON.stringify({ action: 'records.replace', args: {
        collection: 'nexgile_payment_method', id: 'main',
        value: { id: 'main', proveedor: 'PayPal', activo: true, modo: 'sandbox',
          moneda: 'USD', correoReceptor: '',
          bancos: [
            { id: 'banco-1', banco: 'Banreservas', tipo: 'Ahorros',
              numero: '9600000001', titular: 'Titular Prueba', documento: '001-0000000-1' },
            { id: 'banco-2', banco: '', numero: '' }
          ],
          planes: { basico: { precio: 0, precioVisibleRD: 0, dias: 0 },
            profesional: { precio: 25, precioVisibleRD: 1500, dias: 30 },
            empresa: { precio: 50, precioVisibleRD: 3000, dias: 30 } } }
      } })
    });
    assert.strictEqual(r.status, 200, 'guardar cobro');

    r = await pedir('/api/pagos/config', { headers: cliente });
    assert.strictEqual(r.json.bancos.length, 1, 'solo bancos completos salen en la publica');
    assert.strictEqual(r.json.transferenciaActiva, true);

    // Sin referencia ni comprobante no se acepta.
    r = await pedir('/api/pagos/transferencia/reportar', {
      method: 'POST', headers: cliente, body: JSON.stringify({ plan: 'empresa' })
    });
    assert.strictEqual(r.status, 400);

    // Reporte con comprobante: queda pendiente y NO activa todavia.
    r = await pedir('/api/pagos/transferencia/reportar', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ plan: 'empresa', bancoId: 'banco-1',
        referencia: 'REF-123', comprobante: PNG_1X1 })
    });
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    const pagoId = r.json.pago.id;
    assert.strictEqual(r.json.pago.monto, 3000);
    assert.strictEqual(r.json.pago.moneda, 'DOP');
    assert.ok(r.json.pago.comprobanteUrl, 'comprobante guardado');

    r = await pedir('/api/pagos/transferencia/reportar', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ plan: 'empresa', referencia: 'REF-otra' })
    });
    assert.strictEqual(r.json.yaReportado, true, 'no duplica el reporte pendiente');

    // Sin sesion de admin no se puede aprobar.
    r = await pedir('/api/admin/pagos/transferencia/resolver', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ pagoId, decision: 'aprobar' })
    });
    assert.strictEqual(r.status, 401);

    // Admin aprueba: plan activo 30 dias.
    r = await pedir('/api/admin/pagos/transferencia/resolver', {
      method: 'POST', headers: admin,
      body: JSON.stringify({ pagoId, decision: 'aprobar' })
    });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const vencimiento = r.json.alquiler.vencimiento;
    assert.ok(vencimiento > new Date().toISOString().slice(0, 10));

    r = await pedir('/api/pagos/config', { headers: cliente });
    assert.strictEqual(r.json.acceso.nivel, 'empresa', 'plan Avanzado activo tras aprobar');
    assert.strictEqual(r.json.acceso.vencimiento, vencimiento);

    // Aprobar otra vez no suma dias.
    r = await pedir('/api/admin/pagos/transferencia/resolver', {
      method: 'POST', headers: admin,
      body: JSON.stringify({ pagoId, decision: 'aprobar' })
    });
    assert.strictEqual(r.json.yaEstaba, true);
    r = await pedir('/api/pagos/config', { headers: cliente });
    assert.strictEqual(r.json.acceso.vencimiento, vencimiento, 'sin doble suma de dias');

    // Rechazo: otro cliente reporta y el admin rechaza; no se activa.
    r = await pedir('/api/pagos/transferencia/reportar', {
      method: 'POST', headers: otro,
      body: JSON.stringify({ plan: 'profesional', referencia: 'REF-falsa' })
    });
    assert.strictEqual(r.status, 201);
    const pagoFalso = r.json.pago.id;
    r = await pedir('/api/admin/pagos/transferencia/resolver', {
      method: 'POST', headers: admin,
      body: JSON.stringify({ pagoId: pagoFalso, decision: 'rechazar' })
    });
    assert.strictEqual(r.json.pago.estado, 'Rechazado');
    r = await pedir('/api/pagos/config', { headers: otro });
    assert.strictEqual(r.json.acceso.enPrueba, true,
      'el rechazo no convierte el mes gratis en plan pagado');

    console.log('OK prueba-pagos-banco: reportar, pendiente, aprobar, idempotente y rechazo.');
  } finally {
    servidor.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
