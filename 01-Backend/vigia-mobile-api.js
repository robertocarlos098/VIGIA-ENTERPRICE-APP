'use strict';
/* VIGIA Mobile: login de usuarios y datos por usuario (records.*)
   guardados en Supabase. El limite de usuarios de la prueba vive
   solo aqui y en la variable de Render, nunca en la pantalla.
   Sin dependencias: solo Node. La llave de servicio vive SOLO en el
   backend (Render), nunca en el frontend.

   Variables en Render:
     SUPABASE_URL=https://oqsnuxcyoxohhfugqhyi.supabase.co
     SUPABASE_SERVICE_ROLE_KEY=<secreta, solo backend>
     MOBILE_SESSION_SECRET=<secreto largo>
     VIGIA_MOBILE_MAX_USUARIOS=100

   Montado en server.js: manejarVigiaMobile(req, res) en /api/mobile/*
*/
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const COLECCIONES = new Set([
  'projects', 'bitacora', 'inventario', 'noconformidades', 'sync',
  'lugares', 'ajustes', 'motores', 'modulos', 'notifread', 'gpspin',
  'fotos', 'documentos', 'gastos', 'personal', 'cronograma'
]);

function config() {
  return {
    supabaseUrl: (process.env.SUPABASE_URL || 'https://oqsnuxcyoxohhfugqhyi.supabase.co').replace(/\/$/, ''),
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '',
    secreto: process.env.MOBILE_SESSION_SECRET || process.env.ADMIN_SESSION_SECRET || '',
    maxUsuarios: Math.max(1, Number(process.env.VIGIA_MOBILE_MAX_USUARIOS) || 100)
  };
}

function peticionSupabase(ruta, metodo, cuerpo, cabecerasExtra) {
  const cfg = config();
  return new Promise((resolve, reject) => {
    if (!cfg.serviceKey) {
      reject(new Error('Falta SUPABASE_SERVICE_ROLE_KEY en el backend.'));
      return;
    }
    const url = new URL(cfg.supabaseUrl + ruta);
    const datos = cuerpo == null ? null : Buffer.from(JSON.stringify(cuerpo));
    const lib = url.protocol === 'http:' ? http : https;
    const req = lib.request({
      hostname: url.hostname,
      port: url.port || (url.protocol === 'http:' ? 80 : 443),
      path: url.pathname + url.search,
      method: metodo,
      headers: Object.assign({
        apikey: cfg.serviceKey,
        Authorization: 'Bearer ' + cfg.serviceKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      }, datos ? { 'Content-Length': datos.length } : {}, cabecerasExtra || {})
    }, (res) => {
      const partes = [];
      res.on('data', (p) => partes.push(p));
      res.on('end', () => {
        const texto = Buffer.concat(partes).toString('utf8');
        let json = null;
        try { json = texto ? JSON.parse(texto) : null; } catch (e) { json = null; }
        resolve({ status: res.statusCode, headers: res.headers, json, texto });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

function errorSupabase(r, mensaje) {
  const detalle = (r.json && (r.json.message || r.json.hint || r.json.code)) || r.texto || '';
  const err = new Error(mensaje + (detalle ? ' (' + String(detalle).slice(0, 160) + ')' : ''));
  err.status = 502;
  return err;
}

/* ---------- Claves y token de sesion ---------- */
function hashClave(clave, salt) {
  return crypto.scryptSync(String(clave), salt, 64).toString('hex');
}
function crearToken(usuario) {
  const cfg = config();
  if (!cfg.secreto) throw new Error('Falta MOBILE_SESSION_SECRET en el backend.');
  const payload = Buffer.from(JSON.stringify({
    sub: usuario.id, email: usuario.email, nombre: usuario.nombre || '',
    exp: Date.now() + 30 * 24 * 60 * 60 * 1000
  })).toString('base64url');
  const firma = crypto.createHmac('sha256', cfg.secreto).update(payload).digest('base64url');
  return payload + '.' + firma;
}
function verificarToken(token) {
  const cfg = config();
  if (!token || !cfg.secreto) return null;
  const partes = String(token).split('.');
  if (partes.length !== 2) return null;
  const esperada = crypto.createHmac('sha256', cfg.secreto).update(partes[0]).digest('base64url');
  const a = Buffer.from(partes[1]);
  const b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8'));
    if (!payload.sub || payload.exp < Date.now()) return null;
    return payload;
  } catch (e) { return null; }
}

/* ---------- Usuarios ---------- */
async function contarUsuarios() {
  const r = await peticionSupabase(
    '/rest/v1/vigia_mobile_usuarios?select=id', 'GET', null,
    { Prefer: 'count=exact', Range: '0-0' });
  if (r.status >= 400) throw errorSupabase(r, 'No se pudo contar los usuarios de VIGIA Mobile.');
  const rango = String(r.headers['content-range'] || '');
  const total = Number(rango.split('/')[1]);
  if (Number.isFinite(total)) return total;
  return Array.isArray(r.json) ? r.json.length : 0;
}
async function buscarUsuario(email) {
  const r = await peticionSupabase(
    '/rest/v1/vigia_mobile_usuarios?select=*&email=eq.' + encodeURIComponent(email) + '&limit=1',
    'GET', null);
  if (r.status >= 400) throw errorSupabase(r, 'No se pudo buscar el usuario.');
  return Array.isArray(r.json) && r.json.length ? r.json[0] : null;
}
function usuarioPublico(u) {
  return { id: u.id, nombre: u.nombre || '', email: u.email, plan: u.plan || 'prueba' };
}

async function registrar(cuerpo) {
  const nombre = String(cuerpo.nombre || '').trim().slice(0, 120);
  const email = String(cuerpo.email || '').trim().toLowerCase();
  const clave = String(cuerpo.contrasena || '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const e = new Error('Escribe un correo válido.'); e.status = 400; throw e;
  }
  if (clave.length < 8) {
    const e = new Error('La contraseña debe tener al menos 8 caracteres.'); e.status = 400; throw e;
  }
  const cfg = config();
  const registrados = await contarUsuarios();
  if (registrados >= cfg.maxUsuarios) {
    const e = new Error('El registro está cerrado por ahora. ' +
      'Pide acceso al administrador de VIGIA.');
    e.status = 403; throw e;
  }
  if (await buscarUsuario(email)) {
    const e = new Error('Ese correo ya tiene cuenta. Entra con tu contraseña.');
    e.status = 409; throw e;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const nuevo = {
    id: crypto.randomUUID(),
    nombre, email, salt,
    clave_hash: hashClave(clave, salt),
    plan: 'prueba', suspendido: false
  };
  const r = await peticionSupabase('/rest/v1/vigia_mobile_usuarios', 'POST', nuevo,
    { Prefer: 'return=representation' });
  if (r.status === 409 || /duplicate|unique/i.test(r.texto)) {
    const e = new Error('Ese correo ya tiene cuenta. Entra con tu contraseña.');
    e.status = 409; throw e;
  }
  if (/VIGIA_MOBILE_CUPO/.test(r.texto)) {
    const e = new Error('El registro está cerrado por ahora. ' +
      'Pide acceso al administrador de VIGIA.');
    e.status = 403; throw e;
  }
  if (r.status >= 400) throw errorSupabase(r, 'No se pudo crear la cuenta.');
  const creado = Array.isArray(r.json) && r.json.length ? r.json[0] : nuevo;
  return { token: crearToken(creado), usuario: usuarioPublico(creado) };
}

async function entrar(cuerpo) {
  const email = String(cuerpo.email || '').trim().toLowerCase();
  const clave = String(cuerpo.contrasena || '');
  const u = await buscarUsuario(email);
  const ok = u && crypto.timingSafeEqual(
    Buffer.from(hashClave(clave, u.salt)), Buffer.from(u.clave_hash));
  if (!ok) {
    const e = new Error('Correo o contraseña incorrectos.'); e.status = 401; throw e;
  }
  if (u.suspendido) {
    const e = new Error('Tu cuenta está suspendida. Habla con el administrador de VIGIA.');
    e.status = 403; throw e;
  }
  return { token: crearToken(u), usuario: usuarioPublico(u) };
}


async function entrarOauth(cuerpo) {
  const accessToken = String(cuerpo.access_token || '');
  if (!accessToken) {
    const e = new Error('Falta la sesión de Google/Apple.'); e.status = 400; throw e;
  }
  const r = await peticionSupabase('/auth/v1/user', 'GET', null,
    { Authorization: 'Bearer ' + accessToken });
  const email = String((r.json && r.json.email) || '').trim().toLowerCase();
  if (r.status >= 400 || !email) {
    const e = new Error('No se pudo confirmar tu cuenta de Google/Apple. Entra otra vez.');
    e.status = 401; throw e;
  }
  const u = await buscarUsuario(email);
  if (!u) {
    const meta = (r.json && r.json.user_metadata) || {};
    return registrar({
      nombre: String(meta.full_name || meta.name || email.split('@')[0]).slice(0, 120),
      email, contrasena: crypto.randomBytes(24).toString('hex')
    });
  }
  if (u.suspendido) {
    const e = new Error('Tu cuenta está suspendida. Habla con el administrador de VIGIA.');
    e.status = 403; throw e;
  }
  return { token: crearToken(u), usuario: usuarioPublico(u) };
}

async function recuperar(cuerpo) {
  const email = String(cuerpo.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const e = new Error('Escribe tu correo completo.'); e.status = 400; throw e;
  }
  await peticionSupabase('/auth/v1/recover', 'POST', { email }).catch(() => null);
  return { ok: true };
}

/* ---------- Datos por usuario (records.*) ---------- */
async function acciones(usuarioId, cuerpo) {
  const action = String(cuerpo.action || '');
  const args = cuerpo.args || {};
  const coleccion = String(args.collection || '');
  if (!COLECCIONES.has(coleccion)) {
    const e = new Error('Colección no permitida: ' + coleccion); e.status = 400; throw e;
  }
  const base = '/rest/v1/vigia_mobile_registros';
  const filtroUsuario = 'usuario_id=eq.' + encodeURIComponent(usuarioId);

  if (action === 'records.list') {
    const limite = Math.min(20000, Math.max(1, Number(args.limit) || 5000));
    const r = await peticionSupabase(
      base + '?select=id,valor&' + filtroUsuario +
      '&coleccion=eq.' + encodeURIComponent(coleccion) +
      '&order=creado_en.asc&limit=' + limite, 'GET', null);
    if (r.status >= 400) throw errorSupabase(r, 'No se pudieron cargar los datos.');
    return { records: (r.json || []).map((f) => ({ id: f.id, value: f.valor })) };
  }
  if (action === 'records.create') {
    const valor = Object.assign({}, args.value || {});
    const id = crypto.randomUUID();
    valor.id = id;
    const r = await peticionSupabase(base, 'POST',
      { id, usuario_id: usuarioId, coleccion, valor },
      { Prefer: 'return=representation' });
    if (r.status >= 400) throw errorSupabase(r, 'No se pudo guardar el registro.');
    return { id };
  }
  if (action === 'records.replace') {
    const id = String(args.id || (args.value && args.value.id) || '');
    if (!id || id.indexOf('tmp-') === 0 || id.indexOf('seed-') === 0) {
      return acciones(usuarioId, { action: 'records.create', args });
    }
    const valor = Object.assign({}, args.value || {}, { id });
    const r = await peticionSupabase(
      base + '?id=eq.' + encodeURIComponent(id) + '&' + filtroUsuario,
      'PATCH', { valor, actualizado_en: new Date().toISOString() },
      { Prefer: 'return=representation' });
    if (r.status >= 400) throw errorSupabase(r, 'No se pudo actualizar el registro.');
    if (!Array.isArray(r.json) || !r.json.length) {
      const ins = await peticionSupabase(base, 'POST',
        { id, usuario_id: usuarioId, coleccion, valor },
        { Prefer: 'return=representation' });
      if (ins.status >= 400) throw errorSupabase(ins, 'No se pudo guardar el registro.');
    }
    return { id };
  }
  if (action === 'records.delete') {
    const id = String(args.id || '');
    if (id && id.indexOf('tmp-') !== 0 && id.indexOf('seed-') !== 0) {
      const r = await peticionSupabase(
        base + '?id=eq.' + encodeURIComponent(id) + '&' + filtroUsuario,
        'DELETE', null);
      if (r.status >= 400) throw errorSupabase(r, 'No se pudo eliminar el registro.');
    }
    return { ok: true };
  }
  const e = new Error('Acción no permitida: ' + action); e.status = 400; throw e;
}

/* ---------- HTTP ---------- */
function leerCuerpo(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  return new Promise((resolve) => {
    const partes = [];
    let total = 0;
    req.on('data', (p) => { total += p.length; if (total < 25 * 1024 * 1024) partes.push(p); });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); }
      catch (e) { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}
function responder(res, status, obj) {
  const texto = JSON.stringify(obj);
  if (typeof res.status === 'function' && typeof res.json === 'function' && res.headersSent !== true && res.setHeader) {
    try { res.status(status).json(obj); return; } catch (e) { /* sigue abajo */ }
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(texto);
}

async function manejar(req, res, next) {
  const ruta = String(req.url || '').split('?')[0];
  if (ruta.indexOf('/api/mobile/') !== 0) {
    if (typeof next === 'function') return next();
    return responder(res, 404, { error: 'Ruta no encontrada.' });
  }
  try {
    if (ruta === '/api/mobile/cupo' && req.method === 'GET') {
      const cfg = config();
      const registrados = await contarUsuarios();
      return responder(res, 200, {
        registrados, maximo: cfg.maxUsuarios,
        quedan: Math.max(0, cfg.maxUsuarios - registrados)
      });
    }
    if (ruta === '/api/mobile/registro' && req.method === 'POST') {
      return responder(res, 200, await registrar(await leerCuerpo(req)));
    }
    if (ruta === '/api/mobile/login' && req.method === 'POST') {
      return responder(res, 200, await entrar(await leerCuerpo(req)));
    }
    if (ruta === '/api/mobile/login-oauth' && req.method === 'POST') {
      return responder(res, 200, await entrarOauth(await leerCuerpo(req)));
    }
    if (ruta === '/api/mobile/recuperar' && req.method === 'POST') {
      return responder(res, 200, await recuperar(await leerCuerpo(req)));
    }
    const cabecera = String(req.headers.authorization || '');
    const sesion = verificarToken(cabecera.replace(/^Bearer\s+/i, ''));
    if (!sesion) return responder(res, 401, { error: 'Inicia sesión en VIGIA Mobile.' });
    if (ruta === '/api/mobile/sesion' && req.method === 'GET') {
      return responder(res, 200, {
        usuario: { id: sesion.sub, email: sesion.email, nombre: sesion.nombre }
      });
    }
    if (ruta === '/api/mobile/acciones' && req.method === 'POST') {
      const data = await acciones(sesion.sub, await leerCuerpo(req));
      return responder(res, 200, { ok: true, data });
    }
    return responder(res, 404, { error: 'Ruta de VIGIA Mobile no encontrada.' });
  } catch (err) {
    return responder(res, err.status || 500, { error: err.message || 'Error del servidor.' });
  }
}

function montarVigiaMobile(app) {
  app.use('/api/mobile', (req, res, next) => {
    req.url = '/api/mobile' + (req.url === '/' ? '' : req.url);
    manejar(req, res, next);
  });
}

module.exports = { montarVigiaMobile, manejarVigiaMobile: manejar, _internos: { hashClave, crearToken, verificarToken } };
