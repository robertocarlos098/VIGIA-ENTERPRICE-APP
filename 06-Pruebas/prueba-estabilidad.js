'use strict';
/* Prueba de estabilidad y concurrencia:
   70 ingenieros nuevos inician sesion y guardan a la vez, cada uno con una
   obra y una foto. Se verifica que:
   - ninguno recibe error ni pisa los datos de otro;
   - la foto no queda en base64 dentro del estado ni del documento admin,
     solo su URL corta /api/fotos/...;
   - la foto se puede descargar por esa URL;
   - el respaldo incluye las fotos separadas. */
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
      const partes = [];
      res.on('data', (c) => partes.push(c));
      res.on('end', () => {
        const buffer = Buffer.concat(partes);
        const texto = buffer.toString('utf8');
        let json = null;
        try { json = JSON.parse(texto); } catch (e) { /* binario o html */ }
        resolve({ status: res.statusCode, json, texto, buffer, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

const FOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

async function main() {
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-estabilidad-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
      RESPALDO_AUTOMATICO: 'false'
    },
    almacen,
    validarToken: async (token) => {
      const m = String(token || '').match(/^token-ing-(\d+)$/);
      if (!m) {
        const e = new Error('sesion no valida'); e.status = 401; throw e;
      }
      return {
        id: 'ing-' + m[1],
        email: 'ing' + m[1] + '@ejemplo.com',
        nombre: 'Ingeniero ' + m[1]
      };
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const admin = { 'X-Admin-Key': 'clave-admin-prueba' };
  try {
    const total = 70;
    const inicios = await Promise.all(Array.from({ length: total }, (_, i) => {
      const n = i + 1;
      const estado = {
        obras: [{
          id: 'obra-' + n, name: 'Obra del ingeniero ' + n, code: 'OB' + n,
          zone: 'La Romana', coords: '18.4273, -68.9728', resp: 'Ingeniero ' + n,
          monto: '100000', avance: 10, estado: 'Activo', archivada: false,
          fotos: [{ id: 'f1', name: 'frente.jpg', fecha: '2026-12-19', src: FOTO }],
          evidencias: [], notas: [], incidencias: [], equipos: [],
          herramientas: [], almacen: []
        }],
        entradas: [], lugares: []
      };
      return pedir(puerto, 'PUT', '/api/estado', estado, {
        Authorization: 'Bearer token-ing-' + n, 'X-Vigia-Version': '0'
      });
    }));
    inicios.forEach((r, i) => {
      assert.strictEqual(r.status, 200, 'ing ' + (i + 1) + ': ' + JSON.stringify(r.json));
      assert.strictEqual(r.json.sincronizado, true, 'ing ' + (i + 1) + ' sincroniza');
      assert.strictEqual(r.json.fotosExtraidas, 1, 'ing ' + (i + 1) + ' foto extraida');
    });

    /* Cada estado guardado lleva URL corta, nunca la foto en base64. */
    const estados = await almacen.listEstados();
    assert.strictEqual(estados.length, total);
    estados.forEach((e) => {
      const texto = JSON.stringify(e.estado);
      assert.ok(!texto.includes('data:image/'), 'estado sin foto en base64');
      assert.ok(texto.includes('/api/fotos/f'), 'estado con URL de foto');
    });

    /* La privada recibe 70 clientes, 70 proyectos y 70 documentos foto. */
    const clientes = await almacen.listRecords('nexgile_clients', 5000);
    const proyectos = await almacen.listRecords('nexgile_projects', 5000);
    const documentos = await almacen.listRecords('nexgile_documents', 5000);
    assert.strictEqual(clientes.length, total);
    assert.strictEqual(proyectos.length, total);
    const fotosDoc = documentos.map((d) => d.value).filter((d) => d.type === 'Foto');
    assert.strictEqual(fotosDoc.length, total);
    fotosDoc.forEach((d) => {
      assert.ok(/^\/api\/fotos\/f[a-f0-9]{36}$/.test(d.src), 'documento con URL corta: ' + d.src);
      assert.ok(!JSON.stringify(d).includes('data:image/'), 'documento sin base64');
    });

    /* La foto se descarga por su URL con cache inmutable. */
    const descarga = await pedir(puerto, 'GET', fotosDoc[0].src);
    assert.strictEqual(descarga.status, 200);
    assert.strictEqual(descarga.headers['content-type'], 'image/jpeg');
    assert.ok(String(descarga.headers['cache-control']).includes('immutable'));
    assert.ok(descarga.buffer.length > 0);
    assert.strictEqual(descarga.buffer[0], 0xff);
    assert.strictEqual(descarga.buffer[1], 0xd8);

    /* Subida directa de foto (canal que usa la publica antes del estado). */
    const subida = await pedir(puerto, 'POST', '/api/fotos', {
      clave: 'obra:obra-1:foto:f2', obraId: 'obra-1', nombre: 'detalle.jpg', datos: FOTO
    }, { Authorization: 'Bearer token-ing-1' });
    assert.strictEqual(subida.status, 201, JSON.stringify(subida.json));
    assert.ok(/^\/api\/fotos\/f[a-f0-9]{36}$/.test(subida.json.url));
    const repetida = await pedir(puerto, 'POST', '/api/fotos', {
      clave: 'obra:obra-1:foto:f2', obraId: 'obra-1', nombre: 'detalle.jpg', datos: FOTO
    }, { Authorization: 'Bearer token-ing-1' });
    assert.strictEqual(repetida.json.url, subida.json.url, 'repetir la subida da la misma URL');

    /* Foto invalida y sin sesion se rechazan. */
    const invalida = await pedir(puerto, 'POST', '/api/fotos', {
      clave: 'x', datos: 'data:image/jpeg;base64,aG9sYQ=='
    }, { Authorization: 'Bearer token-ing-1' });
    assert.strictEqual(invalida.status, 400);
    const sinSesion = await pedir(puerto, 'POST', '/api/fotos', {
      clave: 'x', datos: FOTO
    });
    assert.strictEqual(sinSesion.status, 401);

    /* Estado de comunicacion cuenta sin listar miles de registros. */
    const comunicacion = await pedir(puerto, 'GET', '/api/admin/estado-comunicacion', null, admin);
    assert.strictEqual(comunicacion.status, 200);
    assert.strictEqual(comunicacion.json.clientes, total);
    assert.strictEqual(comunicacion.json.proyectosDesdePublica, total);

    /* El respaldo completo incluye las fotos separadas. */
    const respaldo = await pedir(puerto, 'GET', '/api/admin/respaldo', null, admin);
    assert.strictEqual(respaldo.status, 200);
    assert.ok(Array.isArray(respaldo.json.fotos), 'respaldo con fotos');
    assert.strictEqual(respaldo.json.fotos.length, total + 1);

    console.log('OK estabilidad: 70 ingenieros en paralelo, fotos fuera del estado y del HTML.');
  } finally {
    await new Promise((r) => servidor.close(r));
    if (almacen.flush) await almacen.flush();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
