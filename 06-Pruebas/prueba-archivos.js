'use strict';
/* Archivos foto/PDF: publica <-> privada sin base64 en estado/documentos. */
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
        try { json = JSON.parse(texto); } catch (e) { /* binario */ }
        resolve({ status: res.statusCode, json, texto, buffer, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}
const FOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const PDF = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n').toString('base64');
const PDF2 = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n% evidencia dos\n%%EOF\n').toString('base64');
const PDF3 = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n% cierre de calle\n%%EOF\n').toString('base64');

async function main() {
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-archivos-'));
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
      if (token !== 'token-cliente') { const e = new Error('sesion no valida'); e.status = 401; throw e; }
      return { id: 'usuario-1', email: 'cliente@ejemplo.com', nombre: 'Cliente Prueba' };
    }
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const puerto = servidor.address().port;
  const sesion = { Authorization: 'Bearer token-cliente' };
  const admin = { 'X-Admin-Key': 'clave-admin-prueba' };
  async function listar(coleccion) {
    const r = await pedir(puerto, 'POST', '/api/admin/acciones',
      { action: 'records.list', collection: coleccion, limit: 100 }, admin);
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    return r.json.records;
  }
  try {
    const estado = {
      obras: [{
        id: 'obra-1', name: 'Torre Archivos', code: 'TA01', zone: 'La Romana',
        coords: '18.4273, -68.9728', resp: 'Ing. Prueba', monto: '100000',
        avance: 10, estado: 'Activo', archivada: false,
        fotos: [{ id: 'f1', name: 'frente.jpg', fecha: '2026-12-19', src: FOTO }],
        evidencias: [{ id: 'e1', texto: 'Informe de losa', estado: 'Pendiente', fecha: '2026-12-19',
          adjunto: { nombre: 'informe.pdf', tipo: 'application/pdf', datos: PDF } }],
        seguridad: [{ id: 's1', tipo: 'Área segura', estado: 'Activo', calle: 'Calle Duarte',
          descripcion: 'Área segura con conos', fecha: '2026-12-19',
          adjunto: { nombre: 'cierre.pdf', tipo: 'application/pdf', datos: PDF3 } }],
        notas: [], incidencias: [], equipos: [], herramientas: [], almacen: []
      }],
      lugares: [],
      entradas: [{ id: 'en1', fecha: '2026-12-19', tipo: 'ACTA', act: 'Acta firmada',
        resp: 'Ing. Prueba', obra: 'obra-1', estado: 'Aprobado',
        adjunto: { nombre: 'acta.pdf', tipo: 'application/pdf', datos: PDF2 } }]
    };
    let r = await pedir(puerto, 'PUT', '/api/estado', estado,
      Object.assign({ 'X-Vigia-Version': '0' }, sesion));
    assert.strictEqual(r.status, 200, JSON.stringify(r.json));
    assert.strictEqual(r.json.archivosExtraidos, 4);
    assert.strictEqual(r.json.fotosExtraidas, 4, 'alias viejo se conserva');

    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    assert.strictEqual(r.status, 200);
    const guardado = r.json.estado;
    assert.ok(!JSON.stringify(guardado).includes('data:'), 'estado sin base64');
    assert.ok(/^\/api\/fotos\/f[a-f0-9]{36}$/.test(guardado.obras[0].fotos[0].src));
    assert.ok(/^\/api\/archivos\/f[a-f0-9]{36}$/.test(guardado.obras[0].evidencias[0].adjunto.datos));
    assert.ok(/^\/api\/archivos\/f[a-f0-9]{36}$/.test(guardado.entradas[0].adjunto.datos));
    assert.ok(/^\/api\/archivos\/f[a-f0-9]{36}$/.test(guardado.obras[0].seguridad[0].adjunto.datos),
      'adjunto de seguridad vial extraido a URL corta');

    const proyectos = await listar('nexgile_projects');
    assert.strictEqual(proyectos.length, 1);
    const proyectoId = proyectos[0].id;
    let documentos = await listar('nexgile_documents');
    assert.ok(!JSON.stringify(documentos).includes('data:'), 'documentos sin base64');
    const docFoto = documentos.map((d) => d.value).find((d) => d.type === 'Foto');
    const docEvidencia = documentos.map((d) => d.value).find((d) => d.archivoNombre === 'informe.pdf');
    const docActa = documentos.map((d) => d.value).find((d) => d.archivoNombre === 'acta.pdf');
    assert.ok(docFoto && /^\/api\/fotos\//.test(docFoto.src));
    assert.ok(docEvidencia && docEvidencia.formato === 'PDF' && /^\/api\/archivos\//.test(docEvidencia.src));
    assert.ok(docActa && docActa.formato === 'PDF' && /^\/api\/archivos\//.test(docActa.src),
      'adjunto de bitacora visible como documento en privada');
    const docSeguridad = documentos.map((d) => d.value).find((d) => d.type === 'Seguridad');
    assert.ok(docSeguridad && docSeguridad.archivoNombre === 'cierre.pdf' &&
      /^\/api\/archivos\//.test(docSeguridad.src),
      'seguridad vial visible como documento en privada con su adjunto');

    let descarga = await pedir(puerto, 'GET', docEvidencia.src);
    assert.strictEqual(descarga.status, 200);
    assert.strictEqual(descarga.headers['content-type'], 'application/pdf');
    assert.ok(descarga.buffer.toString('utf8').startsWith('%PDF'));
    descarga = await pedir(puerto, 'GET', docEvidencia.src.replace('/api/archivos/', '/api/fotos/'));
    assert.strictEqual(descarga.status, 200, 'ruta vieja tambien sirve el archivo');

    /* Subida directa: imagen conserva /api/fotos, PDF usa /api/archivos. */
    r = await pedir(puerto, 'POST', '/api/archivos',
      { clave: 'directa-foto', obraId: 'obra-1', nombre: 'directa.jpg', datos: FOTO }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(/^\/api\/fotos\//.test(r.json.url));
    r = await pedir(puerto, 'POST', '/api/archivos',
      { clave: 'directa-pdf', obraId: 'obra-1', nombre: 'directo.pdf', datos: PDF }, sesion);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    assert.ok(/^\/api\/archivos\//.test(r.json.url));
    assert.strictEqual(r.json.formato, 'PDF');

    /* Documento PDF creado en privada: se extrae y baja como evidencia con adjunto. */
    r = await pedir(puerto, 'POST', '/api/admin/acciones', {
      action: 'records.create', collection: 'nexgile_documents',
      value: { id: 'D-ADM-PDF', name: 'Plano aprobado', project: proyectoId, type: 'Documento',
        status: 'Aprobado', date: '2026-12-19', notes: 'Plano', src: PDF2,
        formato: 'PDF', mime: 'application/pdf', archivoNombre: 'plano.pdf' }
    }, admin);
    assert.strictEqual(r.status, 201, JSON.stringify(r.json));
    documentos = await listar('nexgile_documents');
    const docAdmin = documentos.map((d) => d.value).find((d) => d.id === 'D-ADM-PDF');
    assert.ok(docAdmin && /^\/api\/archivos\//.test(docAdmin.src), 'PDF privado guardado como URL');
    r = await pedir(puerto, 'GET', '/api/estado', null, sesion);
    const evidenciaAdmin = r.json.estado.obras[0].evidencias.find((x) => x.id === 'adm-D-ADM-PDF');
    assert.ok(evidenciaAdmin && evidenciaAdmin.adjunto &&
      /^\/api\/archivos\//.test(evidenciaAdmin.adjunto.datos), 'PDF privado llega a la publica');

    /* Documento viejo con base64 se migra al listar en privada. */
    await almacen.upsertRecord('nexgile_documents', 'D-VIEJO', {
      id: 'D-VIEJO', name: 'Viejo.pdf', project: proyectoId, type: 'Documento',
      status: 'Pendiente', date: '2026-12-18', src: PDF, formato: 'PDF'
    }, 'privada');
    documentos = await listar('nexgile_documents');
    const docViejo = documentos.map((d) => d.value).find((d) => d.id === 'D-VIEJO');
    assert.ok(docViejo && /^\/api\/archivos\//.test(docViejo.src), 'documento viejo migrado');

    /* Conflicto 409: no pisa la version nueva; solo limpia el mismo base64. */
    const actual = await almacen.getEstado('usuario-1');
    const estadoNuevo = JSON.parse(JSON.stringify(actual.estado));
    estadoNuevo.obras[0].evidencias[0].adjunto = { nombre: 'nuevo.pdf', tipo: 'application/pdf', datos: PDF2 };
    const puesto = await almacen.putEstado(
      { id: 'usuario-1', email: 'cliente@ejemplo.com' }, estadoNuevo, actual.version);
    r = await pedir(puerto, 'PUT', '/api/estado', estadoNuevo,
      Object.assign({ 'X-Vigia-Version': String(puesto.version - 1) }, sesion));
    assert.strictEqual(r.status, 409);
    const trasConflicto = await almacen.getEstado('usuario-1');
    assert.ok(/^\/api\/archivos\//.test(trasConflicto.estado.obras[0].evidencias[0].adjunto.datos),
      '409 limpia base64 identico sin pisar datos');
    assert.strictEqual(trasConflicto.version, puesto.version + 1);

    console.log('OK archivos: foto/PDF publica <-> privada sin base64 en estado ni documentos.');
  } finally {
    await new Promise((r) => servidor.close(r));
    if (almacen.flush) await almacen.flush();
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
