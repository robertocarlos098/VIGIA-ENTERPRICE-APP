'use strict';
/* Prueba de comunicacion real entre las dos apps, sin demo:
   cliente publico guarda una obra -> aparece en la privada como cliente,
   proyecto, documento, tarea y GPS -> el administrador edita el avance ->
   la obra publica refleja el cambio. Tambien: sesion VIGIA ADMIN con
   usuario y contrasena, conflicto de version 409, sin sesion 401. */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { crearServidor, AlmacenArchivo, parseMonto } = require('../01-Backend/server.js');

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
        try { json = JSON.parse(texto); } catch (e) { /* html */ }
        resolve({ status: res.statusCode, json, texto });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

async function main() {
  assert.strictEqual(parseMonto('$4.82 M'), 4820000);
  assert.strictEqual(parseMonto('850K'), 850000);
  assert.strictEqual(parseMonto('1,200,000'), 1200000);
  assert.strictEqual(parseMonto('4,82 M'), 4820000);

  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'nexgile-vigia-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon'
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
  const adminLegado = { 'X-Admin-Key': 'clave-prueba' };
  let admin = adminLegado;
  try {
    let r = await pedir(puerto, 'GET', '/api/salud');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.supabaseConfigurado, true);
    assert.strictEqual(r.json.adminConfigurado, true);

    r = await pedir(puerto, 'POST', '/api/admin/login',
      { usuario: 'admin', contrasena: 'incorrecta', mantener: true });
    assert.strictEqual(r.status, 401, 'contrasena admin incorrecta debe dar 401');
    r = await pedir(puerto, 'POST', '/api/admin/login',
      { usuario: 'admin', contrasena: 'clave-admin-prueba', mantener: true });
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.token && r.json.token.includes('.'), 'login admin devuelve token firmado');
    admin = { Authorization: 'Bearer ' + r.json.token, 'X-Admin-Session': r.json.token };
    r = await pedir(puerto, 'GET', '/api/admin/sesion', null, admin);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.usuario, 'admin');
    r = await pedir(puerto, 'POST', '/api/admin/recuperar', { usuario: 'admin' });
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.mensaje.includes('ADMIN_PASSWORD'));

    r = await pedir(puerto, 'GET', '/api/estado', null, {});
    assert.strictEqual(r.status, 401, 'sin sesion debe dar 401');

    const estado = {
      obras: [{
        id: 'obra-1', name: 'Torre Prueba', code: 'TP01', sub: 'Estructura',
        zone: 'La Romana', coords: '18.4273, -68.9728', resp: 'Ing. Prueba',
        monto: '$4.82 M', avance: 35, estado: 'Activo', archivada: false,
        fotos: [{ id: 'f1', name: 'frente.jpg', fecha: '2026-12-18', gps: true }],
        evidencias: [{ id: 'e1', texto: 'Vaciado de losa nivel 3', estado: 'Pendiente', fecha: '2026-12-18' }],
        equipos: [], herramientas: [], almacen: [], notas: [{ id: 'n1', texto: 'Llego el acero', fecha: '2026-12-18' }]
      }],
      lugares: [],
      entradas: [{ id: 'en1', fecha: '2026-12-18', tipo: 'ACTA', act: 'Inspeccion de columnas', resp: 'Ing. Prueba', obra: 'obra-1', estado: 'Aprobado' }]
    };
    r = await pedir(puerto, 'PUT', '/api/estado', estado, Object.assign({ 'X-Vigia-Version': '0' }, sesion));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.version, 1);
    assert.strictEqual(r.json.sincronizado, true);
    assert.strictEqual(r.json.proyectos, 1);

    r = await pedir(puerto, 'PUT', '/api/estado', estado, Object.assign({ 'X-Vigia-Version': '0' }, sesion));
    assert.strictEqual(r.status, 409, 'version vieja debe dar conflicto');

    r = await pedir(puerto, 'POST', '/api/admin/acciones', { action: 'records.list', collection: 'nexgile_projects' }, {});
    assert.strictEqual(r.status, 401, 'sin sesion admin debe dar 401');

    async function listar(coleccion) {
      const resp = await pedir(puerto, 'POST', '/api/admin/acciones',
        { action: 'records.list', collection: coleccion, limit: 100 }, admin);
      assert.strictEqual(resp.status, 200, coleccion + ' ' + JSON.stringify(resp.json));
      return resp.json.records;
    }
    const clientes = await listar('nexgile_clients');
    assert.strictEqual(clientes.length, 1);
    assert.strictEqual(clientes[0].value.email, 'cliente@ejemplo.com');

    const proyectos = await listar('nexgile_projects');
    assert.strictEqual(proyectos.length, 1);
    const proyecto = proyectos[0].value;
    assert.strictEqual(proyecto.name, 'Torre Prueba');
    assert.strictEqual(proyecto.budget, 4820000);
    assert.strictEqual(proyecto.progress, 35);
    assert.strictEqual(proyecto.lat, 18.4273);
    assert.strictEqual(proyecto.client, 'Cliente Prueba');

    const documentos = await listar('nexgile_documents');
    assert.strictEqual(documentos.length, 3, 'evidencia + nota + foto');
    const tareas = await listar('nexgile_tasks');
    assert.strictEqual(tareas.length, 1);
    assert.strictEqual(tareas[0].value.progress, 100);
    const gps = await listar('nexgile_gps');
    assert.strictEqual(gps.length, 1);

    r = await pedir(puerto, 'POST', '/api/accion',
      { accion: 'guardar-obra', detalle: { boton: 'Guardar obra' } }, sesion);
    assert.strictEqual(r.status, 201);
    const auditoria = await listar('nexgile_audit');
    assert.strictEqual(auditoria.length, 1);
    assert.strictEqual(auditoria[0].value.module, 'Conexión Área Pública');

    // El administrador sube el avance en la privada; la publica lo recibe.
    const editado = Object.assign({}, proyecto, { progress: 60 });
    r = await pedir(puerto, 'POST', '/api/admin/acciones',
      { action: 'records.replace', collection: 'nexgile_projects', id: proyectos[0].id, value: editado }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));

    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.estado.obras[0].avance, 60, 'la obra publica refleja la edicion privada');
    assert.strictEqual(r.json.version, 2);

    // Documento creado en la privada llega como evidencia a la obra.
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_documents',
      value: { id: 'D-ADM-1', name: 'Informe estructural', project: proyecto.id, type: 'Informe', status: 'Aprobado', date: '2026-12-18', notes: 'Sin observaciones' }
    }, admin);
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.id, 'D-ADM-1');
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.ok(r.json.estado.obras[0].evidencias.some((x) => x.id === 'adm-D-ADM-1'));

    // Tarea creada en la privada llega como entrada; al resincronizar el
    // cliente, ni el documento ni la tarea del administrador se duplican.
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_tasks',
      value: { id: 'T-ADM-1', project: proyecto.id, title: 'Revision del administrador', start: '2026-12-18', deadline: '2026-12-20', progress: 0, assignee: 'Admin' }
    }, admin);
    assert.strictEqual(r.status, 201);
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.ok(r.json.estado.entradas.some((x) => x.id === 'adm-T-ADM-1'));
    const estadoCliente = r.json.estado;
    r = await pedir(puerto, 'PUT', '/api/estado', estadoCliente,
      Object.assign({ 'X-Vigia-Version': String(r.json.version) }, sesion));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual((await listar('nexgile_documents')).length, 4, 'sin documentos duplicados');
    assert.strictEqual((await listar('nexgile_tasks')).length, 2, 'sin tareas duplicadas');
    const proyectoTrasEdicion = (await listar('nexgile_projects')).find((x) => x.id === proyecto.id);
    assert.strictEqual(proyectoTrasEdicion.origen, 'publica', 'editar en la privada no borra el origen');

    // Con Supabase configurado, un dispositivo sin sesion no puede
    // escribir: la identidad del cliente es su cuenta real.
    const disp = { 'X-Vigia-Dispositivo': '123e4567-e89b-12d3-a456-426614174000', 'X-Vigia-Version': '0' };
    r = await pedir(puerto, 'PUT', '/api/estado', {
      obras: [{ id: 'obra-disp', name: 'Obra Dispositivo', zone: 'Santo Domingo', coords: '18.4861, -69.9312', monto: '850K', avance: 10, estado: 'Activo', fotos: [], evidencias: [], notas: [] }],
      entradas: [], lugares: []
    }, disp);
    assert.strictEqual(r.status, 401, 'sin sesion Supabase debe dar 401');
    assert.strictEqual((await listar('nexgile_clients')).length, 1);
    assert.strictEqual((await listar('nexgile_projects')).length, 1);
    assert.strictEqual((await listar('nexgile_gps')).length, 1);

    r = await pedir(puerto, 'GET', '/privada');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('window.NEXGILE_CONFIG={backend:true'));
    assert.ok(r.texto.includes('data-nexgile-puente-backend'));
    assert.ok(r.texto.includes('VIGIA</span> ADMIN'), 'la privada trae la sesion VIGIA ADMIN');
    assert.ok(r.texto.includes('Acceder al Panel'));
    assert.ok(r.texto.includes('Mantener sesión iniciada'));
    assert.ok(!r.texto.includes('window.prompt'), 'ya no pide la clave con prompt');
    assert.ok(!r.texto.includes('if(!window.NEXGILE_CONFIG || !window.NEXGILE_CONFIG.backend) return;'),
      'la sesion se muestra tambien al abrir el HTML suelto');
    assert.ok(r.texto.indexOf('window.NEXGILE_CONFIG') < r.texto.indexOf('data-nexgile-puente-backend'),
      'la configuracion debe ir antes del puente');
    r = await pedir(puerto, 'GET', '/');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('VIGIA'));
    assert.ok(r.texto.includes('vigia-login'), 'la publica conserva su sesion Supabase');
    r = await pedir(puerto, 'GET', '/03-Compartido/01-configuracion.js');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('supabaseUrl'));
    r = await pedir(puerto, 'GET', '/');
    assert.ok(r.texto.includes('Fondo ejecutivo'), 'la publica conserva los wallpapers');
    assert.ok(r.texto.toLowerCase().includes('clima'), 'la publica conserva el clima');
    r = await pedir(puerto, 'GET', '/03-Compartido/manifest.webmanifest');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.short_name, 'VIGIA');
    r = await pedir(puerto, 'GET', '/service-worker.js');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('vigia-red-primero'));
    r = await pedir(puerto, 'GET', '/03-Compartido/icon-192.png');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.length > 1000, 'icono instalable presente');

    console.log('OK: sesion VIGIA ADMIN y publica -> privada -> publica verificados.');
  } finally {
    servidor.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
