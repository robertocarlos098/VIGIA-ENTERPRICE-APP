'use strict';
/* IA viva + portal del cliente (3.1.5.8.0F):
   enlace con nombre, portal solo lectura sin montos, presencia real,
   IA del cliente, IA del ingeniero y IA del admin. */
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
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-ia-viva-'));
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
      if (token !== 'token-ingeniero') {
        const e = new Error('sesion no valida'); e.status = 401; throw e;
      }
      return { id: 'usuario-1', email: 'ing@ejemplo.com', nombre: 'Ingeniero Prueba' };
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const sesion = { Authorization: 'Bearer token-ingeniero' };
  try {
    const hoy = new Date().toISOString();
    const estado = {
      cuenta: { ajustes: {
        tipoIa: 'completa',
        usuario: { nombre: 'Ing. Prueba', cargo: 'Ingeniero civil',
          empresa: 'Constructora Prueba', telefono: '809-555-0100' }
      } },
      obras: [{
        id: 'obra-1', name: 'Torre IA Viva', code: 'TIV01', zone: 'La Romana',
        resp: 'Ing. Prueba', cliente: 'Juan Perez', monto: '987654321',
        avance: 45, estado: 'Activo', archivada: false,
        cronoInicio: '2026-11-01', cronoEntrega: '2027-06-01',
        fotos: [{ src: '/api/fotos/f' + 'a'.repeat(36),
          descripcion: 'Vaciado de losa', ubicacion: 'Nivel 2', fecha: hoy }],
        planos: [{ src: '/api/archivos/f' + 'b'.repeat(36),
          nombre: 'plano-estructural.pdf', fecha: hoy }],
        evidencias: [], seguridad: [], ensayos: [], incidencias: [],
        visitas: [], vencimientos: []
      }],
      entradas: [{
        id: 'b1', fecha: hoy, tipo: 'ACTIVIDAD', clase: 'Obra',
        act: 'Vaciado de losa nivel 2', resp: 'Ing. Prueba',
        obra: 'obra-1', estado: 'Pendiente', refiere: null, adjunto: null
      }]
    };
    let r = await pedir(puerto, 'PUT', '/api/estado', estado,
      Object.assign({ 'X-Vigia-Version': '0' }, sesion));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));

    /* Enlace con nombre del cliente delante del codigo seguro */
    r = await pedir(puerto, 'POST', '/api/enlaces',
      { obraId: 'obra-1', dias: 30, nombreCliente: 'Juan Pérez' }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(r.json.url.includes('/cliente/juan-perez--'),
      'el link lleva el nombre: ' + r.json.url);
    const segmento = new URL(r.json.url).pathname.split('/').pop();
    const token = segmento.split('--').pop();
    assert.ok(token.length >= 20, 'codigo seguro largo');

    /* Portal HTML del cliente */
    r = await pedir(puerto, 'GET', '/cliente/' + segmento);
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('Portal del cliente'), 'sirve el portal nuevo');
    assert.ok(r.texto.includes('iaPregunta'), 'portal con IA para preguntar');
    assert.ok(!r.texto.includes('987654321'), 'html sin montos');

    /* Datos del portal: solo lectura, sin montos ni internos */
    r = await pedir(puerto, 'GET', '/api/cliente/' + segmento);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.obra.nombre, 'Torre IA Viva');
    assert.strictEqual(r.json.obra.avance, 45);
    assert.strictEqual(r.json.enlace.soloLectura, true);
    assert.strictEqual(r.json.cliente.nombre, 'Juan Pérez');
    assert.ok(r.json.fotos.length >= 1, 'fotos para ver y bajar');
    assert.ok(r.json.documentos.some((d) => d.nombre.includes('plano')),
      'documentos para bajar');
    assert.ok(r.json.bitacora.some((b) => JSON.stringify(b).includes('Vaciado')),
      'bitacora visible');
    assert.ok(!JSON.stringify(r.json).includes('987654321'), 'api sin montos');
    assert.ok(r.json.ia && r.json.ia.viva, 'IA viva en el portal');
    assert.ok(typeof r.json.ia.salud === 'number', 'salud de la obra');

    /* El cliente no puede editar: no hay PUT/POST de estado con su enlace */
    r = await pedir(puerto, 'PUT', '/api/cliente/' + segmento, { obras: [] });
    assert.ok([404, 405, 410].includes(r.status), 'cliente no edita: ' + r.status);

    /* Presencia: el portal late y el backend lo sabe */
    r = await pedir(puerto, 'POST', '/api/cliente/' + token + '/presencia',
      { sesionId: 'sesion-cliente-1', estado: 'activo', ruta: '/cliente/' + segmento });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));

    /* IA del cliente responde con la obra real */
    r = await pedir(puerto, 'POST', '/api/cliente/' + token + '/ia',
      { pregunta: '¿Cómo va mi obra?', obraId: 'obra-1' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.ia.respuesta.includes('45'), 'responde con el avance real');
    r = await pedir(puerto, 'POST', '/api/cliente/' + token + '/ia',
      { pregunta: 'Aclárame los puntos importantes', obraId: 'obra-1' });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.ia.respuesta.length > 10, 'aclara puntos importantes');

    /* IA viva del ingeniero: ve al cliente en su portal ahora */
    r = await pedir(puerto, 'GET', '/api/ia/viva', null, sesion);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.viva, true);
    assert.strictEqual(r.json.ia.presencia.enLinea, 1,
      'un cliente viendo su portal ahora');
    assert.ok(r.json.ia.resumen.includes('viendo su portal'));
    r = await pedir(puerto, 'POST', '/api/ia/preguntar',
      { pregunta: '¿Quién está viendo su portal?' }, sesion);
    assert.strictEqual(r.status, 200);
    assert.ok(/1 cliente/.test(r.json.ia.respuesta), r.json.ia.respuesta);

    /* Sin sesion no hay IA del ingeniero */
    r = await pedir(puerto, 'GET', '/api/ia/viva');
    assert.strictEqual(r.status, 401);

    /* IA viva del admin */
    r = await pedir(puerto, 'GET', '/api/admin/ia-viva');
    assert.strictEqual(r.status, 401, 'admin sin sesion no entra');
    r = await pedir(puerto, 'POST', '/api/admin/login',
      { usuario: 'admin', contrasena: 'clave-admin-prueba' });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const admin = { Authorization: 'Bearer ' + r.json.token };
    r = await pedir(puerto, 'GET', '/api/admin/ia-viva', null, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.ia.presencia.enLinea, 1,
      'admin ve al cliente en el portal');
    assert.ok(r.json.ia.enlacesVigentes >= 1, 'enlaces vigentes');
    r = await pedir(puerto, 'POST', '/api/admin/ia/preguntar',
      { pregunta: '¿Quién está viendo su portal?' }, admin);
    assert.strictEqual(r.status, 200);
    assert.ok(/1 cliente/.test(r.json.ia.respuesta), r.json.ia.respuesta);

    console.log('prueba-ia-viva: OK');
  } finally {
    servidor.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
