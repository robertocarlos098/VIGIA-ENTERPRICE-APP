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
    ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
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
  const admin = { 'Content-Type': 'application/json', 'X-Admin-Key': 'clave-admin-prueba' };
  const cliente = { 'Content-Type': 'application/json', Authorization: 'Bearer token-cliente' };
  const otro = { 'Content-Type': 'application/json', Authorization: 'Bearer token-otro' };
  try {
    // Aunque exista una cuenta vieja guardada, nunca sale en la publica.
    let r = await pedir('/api/admin/acciones', {
      method: 'POST', headers: admin,
      body: JSON.stringify({ action: 'records.replace', args: {
        collection: 'nexgile_payment_method', id: 'main',
        value: { id: 'main', proveedor: 'PayPal', activo: true, modo: 'sandbox',
          moneda: 'USD', correoReceptor: 'dueno@ejemplo.do',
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
    assert.strictEqual(avanzado.nombre, 'Empresarial', 'plan empresarial');
    assert.strictEqual(r.json.planes.find((x) => x.id === 'basico').limites.obras, 3,
      'basica 3 obras');
    assert.strictEqual(r.json.planes.find((x) => x.id === 'profesional').limites.obras, 7,
      'profesional 7 obras');
    assert.strictEqual(r.json.correoPayPal, 'dueno@ejemplo.do',
      'correo receptor sale para verse en PayPal');

    r = await pedir('/api/pagos/enlace-externo', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ plan: 'empresa', metodo: 'paypal' })
    });
    assert.strictEqual(r.status, 201, 'enlace externo creado');
    assert.ok(r.json.url.startsWith('https://www.sandbox.paypal.com/cgi-bin/webscr?'),
      'sale a PayPal fuera de la app');
    assert.ok(r.json.url.includes('business=dueno%40ejemplo.do'),
      'en PayPal aparece el correo receptor');
    assert.ok(r.json.url.includes('amount=50.00'), 'monto empresarial');
    assert.ok(r.json.url.includes('custom=' + r.json.pagoId), 'referencia del pago');
    assert.ok(r.json.url.includes('notify_url='), 'aviso de confirmacion');
    r = await pedir('/api/pagos/enlace-externo', {
      method: 'POST', headers: cliente,
      body: JSON.stringify({ plan: 'profesional', metodo: 'tarjeta' })
    });
    assert.strictEqual(r.status, 201, 'tarjeta externa creada');
    assert.ok(r.json.url.includes('amount=25.00'), 'monto profesional');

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
    assert.ok(publica.includes('vigia-movil-coherente') && publica.includes('vigia-smooth-css'), 'scroll fluido instalado');
    assert.ok(publica.includes('vigia-proporcion-fluida-final') && publica.includes('.wrap{width:min(1120px,100%);max-width:1120px') && publica.includes('html{scroll-behavior:auto}'), 'proporcion coherente y scroll sin friza');
    assert.ok(publica.includes('.modal .sec{content-visibility:auto') && publica.includes('@media print{.modal .sec{content-visibility:visible}}') && publica.includes('temporizadorSync') && publica.includes('loading="lazy" decoding="async"'), 'content-visibility solo por seccion, observers con pausa, fotos lazy');
    assert.ok(!publica.includes("usuario=localStorage.getItem('vigia-ultimo-usuario')") && publica.includes('sin sesion validada NO se carga') && publica.includes('vigia-movil-coherente'), 'sin sesion no se pinta el estado de nadie y scroll desbloqueado');
    assert.ok(fs.readFileSync(path.join(__dirname,'../01-Backend/server.js'),'utf8').includes('SUPABASE_PUBLISHABLE_KEY') && publica.includes('sb_publishable: solo en apikey'), 'llaves nuevas solo en apikey y alias publishable');
    assert.ok(publica.includes('function pintarBancos()'), 'pintarBancos existe y no corta la pasarela');
    assert.ok(publica.includes('>Pagar planes</button>'), 'boton Pagar planes en Ajustes');
    assert.ok(publica.includes('pp-checkout') && publica.includes('pp-ir-tarjeta') && publica.includes('pp-ir-paypal'), 'cuadro premium con salida a pasarela');
    assert.ok(publica.includes('.pp-checkout{width:min(380px,100%);max-width:380px;margin:0 auto') && publica.includes('#pp-boton-paypal,#pp-boton-tarjeta{width:min(240px,100%)'), 'pasarela compacta centrada');
    assert.ok(publica.includes('Tu tarjeta no se guarda en VIGIA'), 'tarjeta sin rastro');
    assert.ok(publica.includes('/api/pagos/enlace-externo') && !publica.includes('pp-card-number'), 'pago fuera de la app, sin campos de tarjeta');
    assert.ok(publica.includes('#pp-desplegar{align-self:flex-start;width:auto') && publica.includes('linear-gradient(135deg,#0b1220,#1e3a5f)'), 'boton Pagar planes premium');
    assert.ok(!publica.includes('>Agregar tarjeta</button>'), 'sin boton feo anterior');
    assert.ok(!publica.includes('#pp-desplegar{width:100%'), 'boton Pagar planes no ocupa todo el ancho');
    assert.ok(publica.includes('#pp-boton-paypal{width:min(420px,100%)') && publica.includes('height:32'), 'boton interno de tarjeta contenido y coherente');
    assert.ok(publica.includes('Planes y pagos <span class="pp-premium">Premium</span>'),
      'pasarela premium visible');
    assert.ok(publica.includes('id="usuario-desplegar"') && publica.includes('>Mis datos</button>'),
      'Ajustes Usuario trae boton Mis datos');
    assert.ok(publica.includes('id="usuario-panel" hidden') &&
      publica.includes('name="nombre"') && publica.includes('name="telefono"'),
      'datos de usuario desplegables sin perder campos');
    assert.ok(publica.includes('#usuario-desplegar{align-self:center;width:auto') &&
      publica.includes('background:#2563eb;color:#ffffff') &&
      publica.includes('body.dark #usuario-desplegar{background:#2563eb;color:#ffffff'),
      'boton Mis datos azul pequeno con letras definidas en claro y oscuro');
    assert.ok(publica.includes("boton:'Fondo ejecutivo'") && publica.includes("boton:'Mapa y GPS'") &&
      publica.includes("boton:'Tipo de IA'") && publica.includes("boton:'Fotos y respaldo'"),
      'modulos de Ajustes con botones segun lo que busca el usuario');
    assert.ok(publica.includes('.modulo-boton{align-self:center;width:auto') &&
      publica.includes('body.dark .modulo-boton{background:#2563eb;color:#ffffff') &&
      publica.includes("panel.className='modulo-panel'"),
      'botones de modulos azules pequenos y paneles desplegables');
    assert.ok(publica.includes("contenedor.className='bitacora-ajustes-discretos'") &&
      publica.includes("['Jornada y avisos','Plantillas de bitácora propias','Informe diario en PDF']"),
      'jornada, plantillas e informe se mueven a la bitacora sin duplicar');
    assert.ok(publica.includes("e.target.closest('#prefs-bloque,.bitacora-ajustes-discretos')"),
      'los mismos campos siguen guardando desde la bitacora');
    assert.ok(publica.includes("var version=seccionPorTitulo('Información del software')") &&
      publica.includes('formulario.insertBefore(version,pie)'),
      'Version queda al final del menu de Ajustes');
    assert.ok(publica.includes('.modulo-boton{align-self:center;width:auto;max-width:100%;justify-content:center;min-height:26px;padding:4px 9px') &&
      publica.includes('#usuario-desplegar{align-self:center;width:auto;max-width:100%;justify-content:center;min-height:26px;padding:4px 9px') &&
      publica.includes('#pp-desplegar{align-self:flex-start;width:auto;max-width:100%;justify-content:center;min-height:38px'),
      'solo los botones azules desplegables quedan mas pequenos');
    assert.ok(publica.includes('.bitacora-ajustes-discretos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0 0 12px;align-items:start}') &&
      publica.includes('min-width:0;align-self:start}') &&
      publica.includes('modulos.forEach(function(m){\n    m.panel.hidden=true;'),
      'en bitacora solo se despliega la funcion elegida y las demas no se estiran');
    assert.ok(privada.includes('Recibir pagos · Tarjeta y PayPal'), 'admin recibir pagos visible');
    assert.ok(privada.includes('Agregar correo PayPal receptor'), 'admin agregar PayPal receptor');
    assert.ok(privada.indexOf('Recibir pagos · Tarjeta y PayPal') < privada.indexOf('Ajustes del sistema'),
      'recibir pagos va antes que ajustes del sistema');
    console.log('OK pasarela premium compacta + proporcion coherente + scroll fluido, cero datos bancarios.');
  } finally {
    await new Promise((r) => servidor.close(r));
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
