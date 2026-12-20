'use strict';
/* Prueba de la pasarela basica en Ajustes: admin pone precios,
   publica despliega tarjeta/PayPal y ningun dato bancario sale.
   Ejecutar: node 06-Pruebas/prueba-pagos-banco.js */
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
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
    // Aunque exista una cuenta vieja guardada, nunca sale en la publica.
    let r = await pedir('/api/admin/acciones', {
      method: 'POST', headers: admin,
      body: JSON.stringify({ action: 'records.replace', args: {
        collection: 'nexgile_payment_method', id: 'main',
        value: { id: 'main', proveedor: 'PayPal', activo: true, modo: 'sandbox',
          moneda: 'USD', correoReceptor: '',
          bancos: [{ id: 'banco-1', banco: 'Banco Prueba', tipo: 'Ahorros',
            numero: '9600000001', titular: 'Titular Prueba', documento: '001-0000000-1' }],
          planes: { basico: { precio: 0, precioVisibleRD: 0, dias: 0 },
            profesional: { precio: 25, precioVisibleRD: 1500, dias: 30 },
            empresa: { precio: 50, precioVisibleRD: 3000, dias: 30 } } }
      } })
    });
    assert.strictEqual(r.status, 200, 'guardar cobro');

    r = await pedir('/api/pagos/config', { headers: cliente });
    assert.deepStrictEqual(r.json.bancos, [], 'ningun banco sale en la publica');
    assert.strictEqual(r.json.transferenciaActiva, false);
    const crudo = JSON.stringify(r.json);
    assert.ok(!crudo.includes('9600000001') && !crudo.includes('001-0000000-1'),
      'numero de cuenta y cedula/RNC nunca salen');
    const avanzado = r.json.planes.find((x) => x.id === 'empresa');
    assert.strictEqual(avanzado.precio, 50, 'precio de pasarela viene del admin');
    assert.strictEqual(avanzado.precioVisibleRD, 3000, 'precio RD viene del admin');

    r = await pedir('/api/pagos/transferencia/reportar', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ plan: 'empresa', referencia: 'REF-1' })
    });
    assert.strictEqual(r.status, 410, 'transferencia cerrada');

    const publica = fs.readFileSync(path.join(__dirname, '..', '02-Frontend', '01-Publica', 'index.html'), 'utf8');
    const privada = fs.readFileSync(path.join(__dirname, '..', '02-Frontend', '02-Privada', 'index.html'), 'utf8');
    assert.ok(publica.includes('pp-boton-tarjeta') && publica.includes('pp-boton-paypal'),
      'pasarela tarjeta/PayPal en Ajustes');
    assert.ok(!publica.includes('pp-metodo-banco') && !publica.includes('Pagar por transferencia'),
      'sin metodo bancario en la publica');
    assert.ok(!privada.includes('banco-numero') && !privada.includes('Cuentas bancarias'),
      'admin ya no pide cuentas bancarias');
    assert.ok(publica.includes('vigia-scroll-fluido'), 'scroll fluido instalado');
    console.log('OK pasarela basica: precios del admin, tarjeta/PayPal, cero datos bancarios.');
  } finally {
    await new Promise((r) => servidor.close(r));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
