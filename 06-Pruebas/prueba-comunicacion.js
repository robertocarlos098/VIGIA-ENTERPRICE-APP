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
const { crearServidor, AlmacenArchivo, parseMonto, normalizarDatabaseUrl,
  registrarUsuarioSupabase } = require('../01-Backend/server.js');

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

  const pooler = normalizarDatabaseUrl(
    'postgresql://postgres:clave-real@aws-1-us-east-2.pooler.supabase.com:5432/postgres',
    { SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co' }
  );
  assert.strictEqual(pooler.descripcion.usuario, 'postgres.abcdefghijklmnopqrst');
  assert.strictEqual(pooler.descripcion.usuarioCorregido, true);
  assert.ok(pooler.url.includes('postgres.abcdefghijklmnopqrst:clave-real@'));
  assert.throws(
    () => normalizarDatabaseUrl('postgresql://postgres.ref:[YOUR-PASSWORD]@aws-1-us-east-2.pooler.supabase.com:5432/postgres', {}),
    /YOUR-PASSWORD/
  );
  const directa = normalizarDatabaseUrl(
    '"postgresql://postgres:clave-real@db.abcdefghijklmnopqrst.supabase.co:5432/postgres?sslmode=require"',
    {}
  );
  assert.strictEqual(directa.descripcion.usuario, 'postgres');
  assert.ok(!directa.url.includes('sslmode'));

  // PayPal simulado para probar crear orden + capturar sin red real.
  const paypalFalso = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/v1/oauth2/token') {
        return res.end(JSON.stringify({ access_token: 'token-paypal', expires_in: 3600 }));
      }
      if (req.url === '/v2/checkout/orders') {
        return res.end(JSON.stringify({ id: 'ORDEN-PAYPAL-1', status: 'CREATED' }));
      }
      if (req.url === '/v2/checkout/orders/ORDEN-PAYPAL-1/capture') {
        return res.end(JSON.stringify({
          id: 'ORDEN-PAYPAL-1', status: 'COMPLETED',
          payer: { email_address: 'cliente@ejemplo.com', payer_id: 'PAGADOR1' },
          purchase_units: [{ payments: { captures: [{
            id: 'CAPTURA1', status: 'COMPLETED',
            amount: { value: '25.00', currency_code: 'USD' }
          }] } }]
        }));
      }
      res.writeHead(404); res.end('{}');
    });
  });
  await new Promise((r) => paypalFalso.listen(0, '127.0.0.1', r));
  const puertoPaypal = paypalFalso.address().port;

  // Supabase Auth simulado: registro por backend sin correo de confirmacion.
  const registroVisto = { creadoConfirmado: false, confirmadoDespues: false };
  const supabaseFalso = http.createServer((req, res) => {
    let cuerpo = '';
    req.on('data', (c) => { cuerpo += c; });
    req.on('end', () => {
      const datos = cuerpo ? JSON.parse(cuerpo) : {};
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.method === 'POST' && req.url === '/auth/v1/admin/users') {
        if (datos.email === 'viejo@ejemplo.com') {
          res.writeHead(422);
          return res.end(JSON.stringify({ msg: 'A user with this email address has already been registered' }));
        }
        registroVisto.creadoConfirmado = datos.email_confirm === true;
        return res.end(JSON.stringify({ id: 'nuevo-1', email: datos.email }));
      }
      if (req.method === 'GET' && req.url.startsWith('/auth/v1/admin/users')) {
        return res.end(JSON.stringify({ users: [
          { id: 'viejo-1', email: 'viejo@ejemplo.com', email_confirmed_at: null }
        ] }));
      }
      if (req.method === 'PUT' && req.url === '/auth/v1/admin/users/viejo-1') {
        registroVisto.confirmadoDespues = datos.email_confirm === true;
        return res.end(JSON.stringify({ id: 'viejo-1' }));
      }
      if (req.method === 'POST' && req.url.startsWith('/auth/v1/token')) {
        return res.end(JSON.stringify({
          access_token: 'token-nuevo', refresh_token: 'refresh-nuevo', expires_in: 3600,
          user: { id: 'nuevo-1', email: datos.email }
        }));
      }
      res.writeHead(404); res.end('{}');
    });
  });
  await new Promise((r) => supabaseFalso.listen(0, '127.0.0.1', r));
  const envRegistro = {
    SUPABASE_URL: 'http://127.0.0.1:' + supabaseFalso.address().port,
    SUPABASE_ANON_KEY: 'anon-prueba', SUPABASE_SERVICE_ROLE_KEY: 'servicio-prueba'
  };
  let sesionNueva = await registrarUsuarioSupabase(envRegistro, 'nuevo@ejemplo.com', 'clave123');
  assert.strictEqual(sesionNueva.access_token, 'token-nuevo', 'registro devuelve sesion lista');
  assert.ok(registroVisto.creadoConfirmado, 'la cuenta se crea ya confirmada, sin correo');
  sesionNueva = await registrarUsuarioSupabase(envRegistro, 'viejo@ejemplo.com', 'clave123');
  assert.strictEqual(sesionNueva.access_token, 'token-nuevo', 'cuenta trabada sin confirmar entra');
  assert.ok(registroVisto.confirmadoDespues, 'la cuenta anterior se confirma sola');
  await assert.rejects(
    registrarUsuarioSupabase({ SUPABASE_URL: envRegistro.SUPABASE_URL }, 'x@ejemplo.com', 'clave123'),
    /en activación/, 'sin clave de servicio avisa sin exponer la configuracion');
  supabaseFalso.close();

  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'nexgile-vigia-'));
  const almacen = new AlmacenArchivo(path.join(temporal, 'datos.json'));
  await almacen.init();
  const servidor = crearServidor({
    env: {
      ADMIN_USER: 'admin', ADMIN_PASSWORD: 'clave-admin-prueba',
      ADMIN_SESSION_SECRET: 'secreto-sesion-prueba', ADMIN_API_KEY: 'clave-prueba',
      SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon',
      PAYPAL_CLIENT_ID: 'client-id-prueba', PAYPAL_CLIENT_SECRET: 'secret-prueba',
      PAYPAL_MODE: 'sandbox', PAYPAL_API_BASE: 'http://127.0.0.1:' + puertoPaypal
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
  const adminLegado = { 'X-Admin-Key': 'clave-admin-prueba' };
  let admin = adminLegado;
  try {
    let r = await pedir(puerto, 'GET', '/api/salud');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.ok, true);
    assert.strictEqual(r.json.supabaseConfigurado, undefined, 'salud publica no expone configuracion');
    assert.strictEqual(r.json.baseDatos, undefined, 'salud publica no expone la base');

    r = await pedir(puerto, 'POST', '/api/registro',
      { email: 'nuevo@ejemplo.com', password: 'clave123' });
    assert.strictEqual(r.status, 503, 'sin clave de servicio el registro avisa 503');
    r = await pedir(puerto, 'POST', '/api/registro',
      { email: 'no-es-correo', password: 'clave123' });
    assert.strictEqual(r.status, 400, 'correo invalido se rechaza');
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
    assert.ok(r.json.mensaje.includes('enlace de recuperación'));

    r = await pedir(puerto, 'POST', '/api/admin/logout', {}, admin);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.cerrada, true);
    r = await pedir(puerto, 'GET', '/api/admin/sesion', null, admin);
    assert.strictEqual(r.status, 401, 'token revocado al cerrar sesion debe dar 401');
    r = await pedir(puerto, 'POST', '/api/admin/login',
      { usuario: 'admin', contrasena: 'clave-admin-prueba', mantener: true });
    assert.strictEqual(r.status, 200);
    admin = { Authorization: 'Bearer ' + r.json.token, 'X-Admin-Session': r.json.token };

    r = await pedir(puerto, 'GET', '/api/estado', null, {});
    assert.strictEqual(r.status, 401, 'sin sesion debe dar 401');

    const estado = {
      obras: [{
        id: 'obra-1', name: 'Torre Prueba', code: 'TP01', sub: 'Estructura',
        zone: 'La Romana', coords: '18.4273, -68.9728', resp: 'Ing. Prueba',
        monto: '$4.82 M', avance: 35, estado: 'Activo', archivada: false,
        fotos: [{ id: 'f1', name: 'frente.jpg', fecha: '2026-12-18', gps: true, src: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }],
        evidencias: [{ id: 'e1', texto: 'Vaciado de losa nivel 3', estado: 'Pendiente', fecha: '2026-12-18' }],
        seguridad: [{ id: 's1', tipo: 'Cierre de calle', estado: 'Activo', calle: 'Calle Duarte', descripcion: 'Cierre parcial con conos y paso peatonal', fecha: '2026-12-18' }],
        equipos: [{ id: 'eq1', nombre: 'Cuadrilla A', rol: 'Estructura', turno: 'Mañana', cant: 10 }], herramientas: [{ id: 'h1', nombre: 'Mezcladora', cant: 2, estado: 'Buena' }], almacen: [{ id: 'a1', material: 'Cemento', cant: 50, unidad: 'fundas', minimo: 10 }], incidencias: [{ id: 'i1', descripcion: 'Falta acero', severidad: 'Alta', fecha: '2026-12-18' }], notas: [{ id: 'n1', texto: 'Llego el acero', fecha: '2026-12-18' }],
        personasPrevistas: 18, notaPersonal: 'Cuadrilla completa',
        presupuesto: [{ id: 'p1', nombre: 'Hormigón', presupuesto: 1000000,
          gastos: [{ id: 'g1', fecha: '2026-12-18', concepto: 'Cemento y arena', monto: 250000 }] }],
        valuaciones: [{ id: 'v1', numero: '1', periodo: 'Diciembre', montoContrato: 4820000,
          avanceAnterior: 0, avanceAprobado: 35, monto: 300000, aprobadoPor: 'Ing. Prueba', fecha: '2026-12-18' }],
        subcontratistas: [{ id: 'sc1', nombre: 'Acero RD', alcance: 'Armado de acero', contrato: 500000,
          pagos: [{ id: 'pg1', fecha: '2026-12-18', monto: 200000 }] }],
        clima: [{ id: 'cl1', fecha: '2026-12-18', condicion: 'Lluvia', horas: 6, nota: 'Paro parcial' }],
        planos: [{ id: 'pl1', nombre: 'Plano estructural E-01', estado: 'Aprobado', fecha: '2026-12-18' }],
        visitas: [{ id: 'vi1', nombre: 'Visita municipal', estado: 'Recibida', fecha: '2026-12-18' }],
        ensayos: [{ id: 'ens1', nombre: 'Ensayo de hormigón', estado: 'Aprobado', fecha: '2026-12-18' }],
        asistencia: [{ id: 'as1', nombre: 'Asistencia 18/12', estado: 'Recibida', fecha: '2026-12-18' }],
        vencimientos: [{ id: 've1', nombre: 'Permiso municipal', estado: 'Pendiente', fecha: '2027-01-18' }]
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

    // Proteccion contra el vacio: sin confirmacion de borrado total, un
    // estado sin obras no pisa las obras guardadas.
    r = await pedir(puerto, 'PUT', '/api/estado',
      { esquema: 2, obras: [], entradas: [], lugares: [] },
      Object.assign({ 'X-Vigia-Version': '1' }, sesion));
    assert.strictEqual(r.status, 409, 'estado vacio sin confirmar debe rechazarse');
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.json.estado.obras.length, 1, 'la obra guardada sigue intacta');
    assert.strictEqual(r.json.version, 1, 'la version no avanzo con el vacio');

    r = await pedir(puerto, 'POST', '/api/admin/acciones', { action: 'records.list', collection: 'nexgile_projects' }, {});
    assert.strictEqual(r.status, 401, 'sin sesion admin debe dar 401');

    async function listar(coleccion) {
      const resp = await pedir(puerto, 'POST', '/api/admin/acciones',
        { action: 'records.list', collection: coleccion, limit: 100 }, admin);
      assert.strictEqual(resp.status, 200, coleccion + ' ' + JSON.stringify(resp.json));
      return resp.json.records;
    }
    // Formato real del panel admin: {action, args:{collection}} y respuesta data.records.
    r = await pedir(puerto, 'POST', '/api/admin/acciones',
      { action: 'records.list', args: { collection: 'nexgile_projects' } }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.data.records.length, 1, 'el panel recibe data.records');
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
    assert.strictEqual(proyecto.spent, 250000, 'gastado real desde presupuesto/gastos');
    assert.strictEqual(proyecto.team, 18, 'personas previstas llegan al admin');
    assert.strictEqual(proyecto.docs, 18, 'conteo de documentos de todos los modulos');
    assert.strictEqual(proyecto.vigia.valuacionesTotal, 300000);
    assert.strictEqual(proyecto.vigia.subcontratosTotal, 500000);
    assert.strictEqual(proyecto.vigia.subcontratosPagado, 200000);
    assert.strictEqual(proyecto.vigia.climaHoras, 6);

    const documentos = await listar('nexgile_documents');
    assert.strictEqual(documentos.length, 18, 'todos los modulos de la obra llegan al admin');
    const seguridadDoc = documentos.map((d) => d.value).find((d) => d.type === 'Seguridad');
    assert.ok(seguridadDoc, 'el cierre de calle llega a la privada como Seguridad');
    assert.strictEqual(seguridadDoc.status, 'Activo');
    assert.strictEqual(seguridadDoc.tipoSeguridad, 'Cierre de calle');
    assert.strictEqual(seguridadDoc.calle, 'Calle Duarte');
    const fotoDoc = documentos.map((d) => d.value).find((d) => d.type === 'Foto');
    assert.ok(/^\/api\/fotos\/f[a-f0-9]{36}$/.test(fotoDoc.src), 'la foto llega al admin como URL corta, sin base64 en el documento');
    assert.strictEqual(fotoDoc.formato, 'JPG');
    assert.ok(/KB$/.test(fotoDoc.size), 'la foto llega con su tamano');
    const tareas = await listar('nexgile_tasks');
    assert.strictEqual(tareas.length, 1);
    assert.strictEqual(tareas[0].value.progress, 100);
    const gps = await listar('nexgile_gps');
    assert.strictEqual(gps.length, 1);

    r = await pedir(puerto, 'POST', '/api/accion',
      { accion: 'guardar-obra', detalle: { boton: 'Guardar obra' } }, sesion);
    assert.strictEqual(r.status, 201);
    const auditoria = await listar('nexgile_audit');
    const auditoriaPublica = auditoria.filter((a) => a.value.module === 'Conexión Área Pública');
    assert.strictEqual(auditoriaPublica.length, 1);
    assert.ok(auditoria.some((a) => a.value.module === 'Seguridad'),
      'el registro de seguridad guarda los accesos del administrador');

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
    assert.strictEqual((await listar('nexgile_documents')).length, 19, 'sin documentos duplicados');

    // Cierre de calle creado desde la privada llega a Seguridad en la publica.
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_documents',
      value: { id: 'D-ADM-SEG', name: 'Cierre frente a la obra', project: proyecto.id,
        type: 'Seguridad', status: 'Activo', date: '2026-12-22',
        tipoSeguridad: 'Cierre de calle', calle: 'Calle Duarte',
        descripcionSeguridad: 'Cierre frente a la obra', notes: 'Cierre frente a la obra' }
    }, admin);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    const cierreAdmin = r.json.estado.obras[0].seguridad
      .find((x) => x.id === 'adm-D-ADM-SEG');
    assert.ok(cierreAdmin, 'el cierre admin llega a la publica');
    assert.strictEqual(cierreAdmin.tipo, 'Cierre de calle');
    assert.strictEqual(cierreAdmin.calle, 'Calle Duarte');
    assert.strictEqual(cierreAdmin.descripcion, 'Cierre frente a la obra');
    assert.strictEqual((await listar('nexgile_tasks')).length, 2, 'sin tareas duplicadas');
    const proyectoTrasEdicion = (await listar('nexgile_projects')).find((x) => x.id === proyecto.id);
    assert.strictEqual(proyectoTrasEdicion.origen, 'publica', 'editar en la privada no borra el origen');

    // Editar estado de una evidencia desde admin regresa a la publica.
    const evidencia = (await listar('nexgile_documents')).find((d) => d.value.type === 'Evidencia');
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.replace', collection: 'nexgile_documents', id: evidencia.id,
      value: Object.assign({}, evidencia.value, { status: 'Aprobado' })
    }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.json.estado.obras[0].evidencias.find((x) => x.id === 'e1').estado, 'Aprobado',
      'aprobar evidencia en admin se refleja en la publica');
    assert.strictEqual(r.json.estado.obras[0].evidencias.find((x) => x.id === 'e1').texto,
      'Vaciado de losa nivel 3', 'cambiar estado no duplica ni reescribe la evidencia');

    // Crear desde admin en cada modulo llega a su variable en la publica.
    const creacionesAdmin = [
      { id: 'D-ADM-NOTA', name: 'Nota del admin', type: 'Nota', status: 'Recibida', notes: 'Nota del admin' },
      { id: 'D-ADM-INC', name: 'Incidencia del admin', type: 'Incidencia', status: 'Abierta', notes: 'Revisar acero', severidad: 'Alta' },
      { id: 'D-ADM-EQ', name: 'Cuadrilla B', type: 'Equipo', status: 'Activo', nombreBase: 'Cuadrilla B', rol: 'Acero', turno: 'Tarde', cant: 6 },
      { id: 'D-ADM-HER', name: 'Taladro', type: 'Herramienta', status: 'Buena', nombreBase: 'Taladro', cant: 3 },
      { id: 'D-ADM-ALM', name: 'Arena', type: 'Almacén', status: 'Recibido', material: 'Arena', cant: 20, unidad: 'm3', minimo: 5 },
      { id: 'D-ADM-PRES', name: 'Acero', type: 'Presupuesto', status: 'En orden', nombreBase: 'Acero', presupuesto: 400000, monto: 400000 },
      { id: 'D-ADM-GASTO', name: 'Varillas', type: 'Gasto', status: 'Registrado', concepto: 'Varillas', monto: 50000, partidaId: 'p1' },
      { id: 'D-ADM-VAL', name: 'Valuación 2', type: 'Valuación', status: 'Registrada', numero: '2', periodo: 'Enero', montoContrato: 4820000, avanceAnterior: 35, avanceAprobado: 60, monto: 100000, aprobadoPor: 'Administrador' },
      { id: 'D-ADM-SUB', name: 'Plomería RD', type: 'Subcontratista', status: 'Activo', nombreBase: 'Plomería RD', alcance: 'Tuberías', contrato: 150000, monto: 150000 },
      { id: 'D-ADM-CLIMA', name: 'Viento', type: 'Clima', status: 'Registrado', condicion: 'Viento', horas: 3, nota: 'Paro de grúa' },
      { id: 'D-ADM-PLANO', name: 'Plano admin', type: 'Plano', status: 'Aprobado', notes: 'Plano admin' }
    ];
    for (const valor of creacionesAdmin) {
      r = await pedir(puerto, 'POST', '/api/admin/acciones', {
        action: 'records.create', collection: 'nexgile_documents',
        value: Object.assign({ project: proyecto.id, date: '2026-12-22' }, valor)
      }, admin);
      assert.strictEqual(r.status, 201, valor.type + ' ' + JSON.stringify(r.json));
    }
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    const obraAdmin = r.json.estado.obras[0];
    assert.ok(obraAdmin.notas.some((x) => x.id === 'adm-D-ADM-NOTA'));
    assert.ok(obraAdmin.incidencias.some((x) => x.id === 'adm-D-ADM-INC'));
    assert.strictEqual(obraAdmin.equipos.find((x) => x.id === 'adm-D-ADM-EQ').cant, 6);
    assert.strictEqual(obraAdmin.herramientas.find((x) => x.id === 'adm-D-ADM-HER').cant, 3);
    assert.strictEqual(obraAdmin.almacen.find((x) => x.id === 'adm-D-ADM-ALM').material, 'Arena');
    assert.strictEqual(obraAdmin.presupuesto.find((x) => x.id === 'adm-D-ADM-PRES').presupuesto, 400000);
    assert.strictEqual(obraAdmin.presupuesto.find((x) => x.id === 'p1')
      .gastos.find((x) => x.id === 'adm-D-ADM-GASTO').monto, 50000);
    assert.strictEqual(obraAdmin.valuaciones.find((x) => x.id === 'adm-D-ADM-VAL').monto, 100000);
    assert.strictEqual(obraAdmin.subcontratistas.find((x) => x.id === 'adm-D-ADM-SUB').contrato, 150000);
    assert.strictEqual(obraAdmin.clima.find((x) => x.id === 'adm-D-ADM-CLIMA').horas, 3);
    assert.ok(obraAdmin.planos.some((x) => x.id === 'adm-D-ADM-PLANO'));
    const versionAdmin = r.json.version;
    r = await pedir(puerto, 'PUT', '/api/estado', r.json.estado,
      Object.assign({ 'X-Vigia-Version': String(versionAdmin) }, sesion));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual((await listar('nexgile_documents')).length, 31,
      'resincronizar no duplica lo creado por el admin');

    // Editar campos estructurados y borrar un gasto tambien regresa.
    const docsActuales = await listar('nexgile_documents');
    const almacenDoc = docsActuales.find((d) => d.value.type === 'Almacén' && d.value.vigia && d.value.vigia.itemId === 'a1');
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.replace', collection: 'nexgile_documents', id: almacenDoc.id,
      value: Object.assign({}, almacenDoc.value, { cant: 75, minimo: 15 })
    }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const partidaDoc = (await listar('nexgile_documents'))
      .find((d) => d.value.type === 'Presupuesto' && d.value.vigia && d.value.vigia.itemId === 'p1');
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.replace', collection: 'nexgile_documents', id: partidaDoc.id,
      value: Object.assign({}, partidaDoc.value, { presupuesto: 1200000 })
    }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    const gastoDoc = (await listar('nexgile_documents'))
      .find((d) => d.value.type === 'Gasto' && d.value.vigia && d.value.vigia.itemId === 'g1');
    r = await pedir(puerto, 'POST', '/api/admin/acciones',
      { action: 'records.delete', collection: 'nexgile_documents', id: gastoDoc.id }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.json.estado.obras[0].almacen.find((x) => x.id === 'a1').cant, 75);
    assert.strictEqual(r.json.estado.obras[0].presupuesto.find((x) => x.id === 'p1').presupuesto, 1200000);
    assert.ok(!r.json.estado.obras[0].presupuesto.find((x) => x.id === 'p1')
      .gastos.some((x) => x.id === 'g1'), 'borrar gasto en admin lo quita de la publica');

    // Editar y borrar la tarea creada por admin se refleja en la publica.
    const tareaAdm = (await listar('nexgile_tasks')).find((t) => t.id === 'T-ADM-1');
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.replace', collection: 'nexgile_tasks', id: tareaAdm.id,
      value: Object.assign({}, tareaAdm.value, { title: 'Revision aprobada', status: 'Aprobado', progress: 100 })
    }, admin);
    assert.strictEqual(r.status, 200);
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.json.estado.entradas.find((x) => x.id === 'adm-T-ADM-1').estado, 'Aprobado');
    r = await pedir(puerto, 'POST', '/api/admin/acciones',
      { action: 'records.delete', collection: 'nexgile_tasks', id: 'T-ADM-1' }, admin);
    assert.strictEqual(r.status, 200);
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.ok(!r.json.estado.entradas.some((x) => x.id === 'adm-T-ADM-1'), 'borrar tarea admin la quita de la publica');

    // CRUD completo desde admin: proyecto y cliente propios.
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_projects',
      value: { id: 'P-ADM-1', name: 'Obra del Admin', client: 'Cliente Manual', budget: 100000, spent: 0, progress: 5, status: 'on-track', published: true }
    }, admin);
    assert.strictEqual(r.status, 201);
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_clients',
      value: { id: 'CL-ADM-1', name: 'Cliente Manual', email: 'manual@ejemplo.com', plan: 'Profesional', status: 'Activo', expiry: '2027-12-19' }
    }, admin);
    assert.strictEqual(r.status, 201);
    assert.strictEqual((await listar('nexgile_projects')).length, 2);
    assert.strictEqual((await listar('nexgile_clients')).length, 2);
    const auditoriaAdmin = await listar('nexgile_audit');
    assert.ok(auditoriaAdmin.some((a) => a.value.module === 'VIGIA ADMIN'), 'las acciones del admin quedan auditadas');
    for (const [coleccion, id] of [['nexgile_projects', 'P-ADM-1'], ['nexgile_clients', 'CL-ADM-1']]) {
      r = await pedir(puerto, 'POST', '/api/admin/acciones',
        { action: 'records.delete', collection: coleccion, id }, admin);
      assert.strictEqual(r.status, 200);
    }
    assert.strictEqual((await listar('nexgile_projects')).length, 1);
    assert.strictEqual((await listar('nexgile_clients')).length, 1);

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
    assert.ok(r.texto.includes('Área Administrativa'), 'el panel admin nuevo se sirve en /privada');
    assert.ok(r.texto.includes('Ingeniería en Control'), 'la privada trae la marca VIGIA');
    assert.ok(r.texto.includes('Bitácora') && r.texto.includes('Cerrar Sesión'), 'menu del panel nuevo');
    assert.ok(r.texto.includes('Acceder al Panel'));
    assert.ok(r.texto.includes('Mantener sesión iniciada'));
    assert.ok(!r.texto.includes('window.prompt'), 'ya no pide la clave con prompt');
    assert.ok(r.texto.indexOf('window.NEXGILE_CONFIG') < r.texto.indexOf('Control y gestión de tu plataforma VIGIA'),
      'la configuracion del backend va antes del panel');
    r = await pedir(puerto, 'GET', '/');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('VIGIA'));
    assert.ok(r.texto.includes('vigia-login'), 'la publica conserva su sesion Supabase');
    assert.ok(r.texto.includes('justify-content:flex-start;align-items:center;gap:12px'),
      'dashboard compacto: Ajustes pegado al logo');
    assert.ok(!r.texto.includes('<div><b>VIGIA</b><small>Control legal de obra</small></div>'),
      'sin el texto VIGIA / Control legal de obra en el dashboard');
    r = await pedir(puerto, 'GET', '/03-Compartido/01-configuracion.js');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('supabaseUrl'));
    r = await pedir(puerto, 'GET', '/');
    assert.ok(r.texto.includes('Fondo ejecutivo'), 'la publica conserva los wallpapers');
    assert.ok(r.texto.toLowerCase().includes('clima'), 'la publica conserva el clima');
    assert.ok(r.texto.includes('oscuro neutro: negro y gris'),
      'tema oscuro publico neutro, sin azul oscuro');
    assert.ok(r.texto.includes('#m-fotos .sec > .sh:hover'),
      'sin raya al tocar el menu de la obra');
    assert.ok(r.texto.includes('renovar:!!forzar'),
      'el link automatico solo se revoca al renovar');
    r = await pedir(puerto, 'GET', '/instalar');
    assert.strictEqual(r.status, 200, 'el link de instalacion abre la publica');
    assert.ok(!r.texto.includes('Instalar VIGIA'),
      'sin boton de instalar fuera ni dentro de la app');
    assert.ok(!r.texto.includes('beforeinstallprompt'),
      'ya no se ofrece instalar la app');
    r = await pedir(puerto, 'GET', '/03-Compartido/manifest.webmanifest');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.short_name, 'VIGIA');
    r = await pedir(puerto, 'GET', '/service-worker.js');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.includes('vigia-red-primero'));
    r = await pedir(puerto, 'GET', '/03-Compartido/icon-192.png');
    assert.strictEqual(r.status, 200);
    assert.ok(r.texto.length > 1000, 'icono instalable presente');
    for (const rutaIcono of ['/03-Compartido/icon-512.png',
      '/03-Compartido/icon-maskable-512.png', '/03-Compartido/logo-vigia.png',
      '/favicon.ico', '/apple-touch-icon.png']) {
      r = await pedir(puerto, 'GET', rutaIcono);
      assert.strictEqual(r.status, 200, rutaIcono + ' se sirve');
      assert.ok(r.texto.length > 1000, rutaIcono + ' trae su imagen');
    }
    r = await pedir(puerto, 'GET', '/03-Compartido/manifest.webmanifest');
    assert.ok(r.json.icons.some((i) => i.purpose === 'maskable'),
      'el manifiesto trae icono maskable para Android');

    // Seguridad: el servidor no lista carpetas ni entrega archivos internos.
    const privadaHtml = (await pedir(puerto, 'GET', '/privada')).texto;
    assert.ok(privadaHtml.includes('id="volver-inicio"'), 'volver al inicio identificado');
    assert.ok(privadaHtml.includes("../01-Publica/index.html"),
      'en archivo local volver no sale a la raiz del equipo');
    assert.ok(privadaHtml.includes('id="subir-seguridad-tipo"'),
      'la privada puede crear cierre de calle');
    assert.ok(privadaHtml.includes('--superficie:#171717'),
      'tema oscuro privado neutro');
    assert.ok(privadaHtml.includes('.notificacion,.usuario,.campana'),
      'notificaciones y usuario sin seleccion azul');
    for (const rutaInterna of ['/01-Backend/server.js', '/02-Frontend/',
      '/02-Frontend/02-Privada/index.html', '/.env',
      '/%2e%2e/01-Backend/server.js']) {
      const bloqueada = await pedir(puerto, 'GET', rutaInterna);
      assert.strictEqual(bloqueada.status, 404, rutaInterna + ' no se sirve');
      assert.ok(!bloqueada.texto.includes('crearServidor'), rutaInterna + ' sin codigo');
      assert.ok(!bloqueada.texto.includes('Índice de'), rutaInterna + ' sin listado');
    }

    // Cobro PayPal: admin pone precios, cliente alquila y paga.
    const privadaPreciosHtml = (await pedir(puerto, 'GET', '/privada')).texto;
    assert.ok(privadaPreciosHtml.includes('Recibir pagos · Tarjeta y PayPal') &&
      !privadaPreciosHtml.includes('Cuentas bancarias para transferencia'),
      'Configuracion del admin trae pasarela tarjeta/PayPal sin cuentas bancarias');
    assert.ok(privadaPreciosHtml.includes("campoPlan('empresa','Plan Empresarial')") &&
      privadaPreciosHtml.includes(' · Precio en la app RD$'),
      'El admin pone el precio visible del Plan Empresarial');
    assert.ok(privadaPreciosHtml.includes('Aplicar pasarela y precios en la app'),
      'El admin aplica la pasarela y los precios para la app publica');
    const publicaHtml = (await pedir(puerto, 'GET', '/')).texto;
    assert.ok(!publicaHtml.includes('Pagar por transferencia bancaria') &&
      !publicaHtml.includes('pp-banco-reportar') &&
      publicaHtml.includes('pp-boton-tarjeta') && publicaHtml.includes('pp-boton-paypal'),
      'La publica trae pasarela tarjeta/PayPal sin datos bancarios');
    assert.ok(publicaHtml.includes('>Pagar planes</button>') && publicaHtml.includes('function pintarBancos()') && publicaHtml.includes('#pp-desplegar{align-self:flex-start;width:auto'),
      'Ajustes despliega Pagar planes premium sin cortarse');
    assert.ok(publicaHtml.includes('pp-ir-tarjeta') && publicaHtml.includes('pp-ir-paypal') &&
      !publicaHtml.includes('pp-form-tarjeta'),
      'La publica sale a la pasarela externa de tarjeta/PayPal');
    assert.ok(publicaHtml.includes('id="pp-metodo-tarjeta"') &&
      publicaHtml.includes('id="pp-boton-tarjeta"') &&
      publicaHtml.includes('id="pp-boton-paypal"'),
      'La pasarela sale desplegada dentro de las opciones de pago');
    assert.ok(publicaHtml.includes('/api/pagos/enlace-externo'),
      'La pasarela pide el enlace externo antes de salir a pagar');
    assert.ok(publicaHtml.includes('Tu mes gratis con funciones extras terminó'),
      'La publica avisa cuando se agotan los dias gratis');
    assert.ok(!publicaHtml.includes('var Wm="\n<script>'),
      'el alquiler no debe quedar dentro de la libreria Excel');
    r = await pedir(puerto, 'GET', '/api/admin/salud', null, admin);
    assert.strictEqual(r.json.paypalConfigurado, true);
    assert.strictEqual(r.json.supabaseConfigurado, true);
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.replace',
      args: { collection: 'nexgile_payment_method', id: 'main', value: {
        id: 'main', proveedor: 'PayPal', activo: true, modo: 'sandbox', moneda: 'USD',
        correoReceptor: 'cobros@ejemplo.com',
        planes: {
          basico: { precio: 10, dias: 30 },
          profesional: { precio: 25, precioVisibleRD: 1500, dias: 30 },
          empresa: { precio: 50, precioVisibleRD: 3000, dias: 30 }
        }
      } }
    }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    r = await pedir(puerto, 'GET', '/api/pagos/config');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.json.paypalConfigurado, true);
    assert.strictEqual(r.json.planes.find((x) => x.id === 'profesional').precio, 25);
    assert.strictEqual(r.json.planes.find((x) => x.id === 'profesional').precioVisibleRD, 1500);
    const avanzado = r.json.planes.find((x) => x.id === 'empresa');
    assert.strictEqual(avanzado.nombre, 'Empresarial');
    assert.strictEqual(avanzado.precioVisibleRD, 3000);
    r = await pedir(puerto, 'POST', '/api/pagos/paypal/crear-orden',
      { plan: 'profesional' }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.strictEqual(r.json.ordenId, 'ORDEN-PAYPAL-1');
    assert.strictEqual(r.json.monto, 25);
    r = await pedir(puerto, 'POST', '/api/pagos/paypal/capturar',
      { ordenId: 'ORDEN-PAYPAL-1' }, sesion);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.pago.estado, 'Completado');
    assert.strictEqual(r.json.alquiler.plan, 'Profesional');
    assert.ok(r.json.alquiler.vencimiento > new Date().toISOString().slice(0, 10));
    const clientesPagados = await listar('nexgile_clients');
    assert.strictEqual(clientesPagados[0].value.plan, 'Profesional');
    assert.strictEqual(clientesPagados[0].value.ultimoPago.proveedor, 'PayPal');
    const pagos = await listar('nexgile_payments');
    assert.strictEqual(pagos.length, 1);
    assert.strictEqual(pagos[0].value.estado, 'Completado');
    r = await pedir(puerto, 'POST', '/api/pagos/paypal/webhook',
      { id: 'EV-1', event_type: 'PAYMENT.CAPTURE.COMPLETED',
        resource: { id: 'CAPTURA1', status: 'COMPLETED' } });
    assert.strictEqual(r.status, 200);

    console.log('OK: sesion VIGIA ADMIN, publica -> privada -> publica y cobro PayPal verificados.');
  } finally {
    servidor.close();
    paypalFalso.close();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
