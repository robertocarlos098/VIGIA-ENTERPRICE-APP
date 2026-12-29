'use strict';
/* Prueba de VIGIA Mobile sin llaves reales: levanta un Supabase falso
   (PostgREST minimo) y el backend real, y verifica cupo, registro,
   login, obra con fotos y rechazo al llenarse el cupo.
   Uso: node backend/prueba-mobile-api.js */
const http = require('http');

const usuarios = [];
const registros = [];
function json(res, status, obj, headers) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json' }, headers || {}));
  res.end(JSON.stringify(obj));
}
const supabaseFalso = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const partes = [];
  req.on('data', (p) => partes.push(p));
  req.on('end', () => {
    let cuerpo = null;
    try { cuerpo = JSON.parse(Buffer.concat(partes).toString('utf8') || 'null'); } catch (e) {}
    if (url.pathname === '/rest/v1/vigia_mobile_usuarios') {
      if (req.method === 'GET') {
        const email = url.searchParams.get('email');
        const lista = email
          ? usuarios.filter((u) => 'eq.' + u.email === email)
          : usuarios;
        return json(res, 200, lista, {
          'Content-Range': '0-' + Math.max(0, lista.length - 1) + '/' + usuarios.length
        });
      }
      if (req.method === 'POST') { usuarios.push(cuerpo); return json(res, 201, [cuerpo]); }
    }
    if (url.pathname === '/rest/v1/vigia_mobile_registros') {
      if (req.method === 'GET') {
        const uid = (url.searchParams.get('usuario_id') || '').replace('eq.', '');
        const col = (url.searchParams.get('coleccion') || '').replace('eq.', '');
        return json(res, 200, registros
          .filter((r) => r.usuario_id === uid && r.coleccion === col)
          .map((r) => ({ id: r.id, valor: r.valor })));
      }
      if (req.method === 'POST') { registros.push(cuerpo); return json(res, 201, [cuerpo]); }
      if (req.method === 'PATCH') {
        const id = (url.searchParams.get('id') || '').replace('eq.', '');
        const uid = (url.searchParams.get('usuario_id') || '').replace('eq.', '');
        const fila = registros.find((r) => r.id === id && r.usuario_id === uid);
        if (!fila) return json(res, 200, []);
        fila.valor = cuerpo.valor;
        return json(res, 200, [fila]);
      }
      if (req.method === 'DELETE') {
        const id = (url.searchParams.get('id') || '').replace('eq.', '');
        const i = registros.findIndex((r) => r.id === id);
        if (i >= 0) registros.splice(i, 1);
        return json(res, 204, null);
      }
    }
    return json(res, 404, { message: 'ruta falsa no encontrada: ' + url.pathname });
  });
});

function pedir(puerto, ruta, metodo, cuerpo, token) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo ? Buffer.from(JSON.stringify(cuerpo)) : null;
    const req = http.request({
      hostname: '127.0.0.1', port: puerto, path: ruta, method: metodo,
      headers: Object.assign({ 'Content-Type': 'application/json' },
        datos ? { 'Content-Length': datos.length } : {},
        token ? { Authorization: 'Bearer ' + token } : {})
    }, (res) => {
      const partes = [];
      res.on('data', (p) => partes.push(p));
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(Buffer.concat(partes).toString('utf8') || '{}'); } catch (e) {}
        resolve({ status: res.statusCode, json: j });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

let fallos = 0;
function verificar(nombre, condicion) {
  console.log((condicion ? 'OK   ' : 'FALLO') + ' ' + nombre);
  if (!condicion) fallos++;
}

supabaseFalso.listen(0, '127.0.0.1', async () => {
  const puertoSupa = supabaseFalso.address().port;
  process.env.SUPABASE_URL = 'http://127.0.0.1:' + puertoSupa;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'llave-de-prueba';
  process.env.MOBILE_SESSION_SECRET = 'secreto-de-prueba';
  process.env.VIGIA_MOBILE_MAX_USUARIOS = '2'; // cupo chico para probar el rechazo
  const { manejarVigiaMobile } = require('./vigia-mobile-api');
  const servidor = http.createServer((req, res) => manejarVigiaMobile(req, res));
  servidor.listen(0, '127.0.0.1', async () => {
    const p = servidor.address().port;
    try {
      let r = await pedir(p, '/api/mobile/cupo', 'GET');
      verificar('cupo inicial 0/2', r.status === 200 && r.json.quedan === 2);

      r = await pedir(p, '/api/mobile/registro', 'POST',
        { nombre: 'Ingeniero Uno', email: 'uno@vigia.do', contrasena: 'clave12345' });
      verificar('registro usuario 1 da token', r.status === 200 && !!r.json.token);
      const token1 = r.json.token;

      r = await pedir(p, '/api/mobile/login', 'POST',
        { email: 'uno@vigia.do', contrasena: 'mala-clave' });
      verificar('login con clave mala rechazado', r.status === 401);

      r = await pedir(p, '/api/mobile/login', 'POST',
        { email: 'uno@vigia.do', contrasena: 'clave12345' });
      verificar('login correcto', r.status === 200 && !!r.json.token);

      r = await pedir(p, '/api/mobile/acciones', 'POST', {
        action: 'records.create',
        args: { collection: 'projects', value: {
          name: 'Obra Prueba', cliente: 'Cliente Uno', avance: 10,
          fotos: [{ id: 'foto-1', src: 'data:image/jpeg;base64,AAA', descripcion: 'Foto de la obra' }],
          foto_portada: 'data:image/jpeg;base64,AAA'
        } }
      }, token1);
      verificar('crear obra con fotos', r.status === 200 && !!r.json.data.id);
      const obraId = r.json.data.id;

      r = await pedir(p, '/api/mobile/acciones', 'POST',
        { action: 'records.list', args: { collection: 'projects' } }, token1);
      verificar('listar obra con su foto y portada',
        r.json.data.records.length === 1 &&
        r.json.data.records[0].value.fotos.length === 1 &&
        !!r.json.data.records[0].value.foto_portada);

      r = await pedir(p, '/api/mobile/registro', 'POST',
        { nombre: 'Ingeniera Dos', email: 'dos@vigia.do', contrasena: 'clave12345' });
      verificar('registro usuario 2', r.status === 200);
      const token2 = r.json.token;

      r = await pedir(p, '/api/mobile/acciones', 'POST',
        { action: 'records.list', args: { collection: 'projects' } }, token2);
      verificar('usuario 2 no ve obras del usuario 1', r.json.data.records.length === 0);

      r = await pedir(p, '/api/mobile/registro', 'POST',
        { nombre: 'Tercero', email: 'tres@vigia.do', contrasena: 'clave12345' });
      verificar('cupo lleno rechaza al siguiente (maximo)', r.status === 403);

      r = await pedir(p, '/api/mobile/cupo', 'GET');
      verificar('cupo final 2/2 quedan 0', r.json.registrados === 2 && r.json.quedan === 0);

      r = await pedir(p, '/api/mobile/acciones', 'POST',
        { action: 'records.delete', args: { collection: 'projects', id: obraId } }, token1);
      verificar('borrar obra', r.status === 200);
    } catch (e) {
      console.log('FALLO excepcion: ' + e.message);
      fallos++;
    }
    servidor.close();
    supabaseFalso.close();
    console.log(fallos ? '\n' + fallos + ' fallo(s)' : '\nTodo OK');
    process.exit(fallos ? 1 : 0);
  });
});
