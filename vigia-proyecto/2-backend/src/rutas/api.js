'use strict';

const path = require('path');
const { ErrorHttp } = require('../utilidades/errores');
const { responderJson, leerJson } = require('../utilidades/http');
const { tokenValido } = require('../seguridad/token');
const { configurado, resumenVencimientos, enviarAviso } = require('../servicios/correo');
const { ROLES } = require('../servicios/usuarios');

const COOKIE_SESION = 'vigia_sesion';
const DURACION_COOKIE_SEG = 12 * 60 * 60;

const VERSION = require(path.join(__dirname, '..', '..', '..', 'package.json')).version;
const LIMITE_POR_DEFECTO = 50;
const LIMITE_MAXIMO = 500;

function leerLimite(valor) {
  if (valor === null) return LIMITE_POR_DEFECTO;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 1 || n > LIMITE_MAXIMO) {
    throw new ErrorHttp(400, `limite debe ser un entero entre 1 y ${LIMITE_MAXIMO}`);
  }
  return n;
}

/* El token llega en la cabecera Authorization (la aplicacion) o en la cookie de sesion (el panel admin). */
function tokenDeSesion(req) {
  const cabecera = /^Bearer\s+(.+)$/.exec(req.headers.authorization || '');
  if (cabecera) return cabecera[1];
  const cookie = new RegExp('(?:^|;\\s*)' + COOKIE_SESION + '=([^;]+)').exec(req.headers.cookie || '');
  return cookie ? cookie[1] : null;
}

function cookieSesion(res, cfg, token) {
  const segura = cfg.entorno === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_SESION}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DURACION_COOKIE_SEG}${segura}`);
}

function borrarCookieSesion(res, cfg) {
  const segura = cfg.entorno === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_SESION}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${segura}`);
}

/* Devuelve la sesion de administrador o null. Lo usa el servidor para proteger la carpeta /admin. */
function sesionAdmin(req, cfg, ctx) {
  try {
    return autorizar(req, cfg, ctx, { admin: true });
  } catch (error) {
    return null;
  }
}

/* Operaciones sobre registros que usa el panel admin: listar, crear, reemplazar y borrar. */
async function manejarAcciones(req, res, cfg, ctx) {
  autorizar(req, cfg, ctx, { admin: true });
  const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
  const args = cuerpo.args || {};
  let data;
  switch (cuerpo.action) {
    case 'records.list':
      data = { records: ctx.registros.listar(args.collection) };
      break;
    case 'records.create':
      data = { id: ctx.registros.crear(args.collection, args.value) };
      break;
    case 'records.replace':
      ctx.registros.reemplazar(args.collection, args.id, args.value);
      data = { ok: true };
      break;
    case 'records.delete':
      ctx.registros.borrar(args.collection, args.id);
      data = { ok: true };
      break;
    default:
      throw new ErrorHttp(400, 'Acción no soportada');
  }
  return responderJson(req, res, cfg, 200, { data });
}

/* Sin usuarios ni clave de maquina el servidor queda abierto (primer uso, antes de crear el administrador).
   Con usuarios, cada peticion necesita una sesion valida. La clave de maquina sigue aceptada para integraciones. */
function autorizar(req, cfg, ctx, opciones = {}) {
  if (cfg.tokenApi && tokenValido(req, cfg)) return { usuario: 'maquina', nombre: 'Integración', rol: 'admin' };
  if (!cfg.tokenApi && !ctx.usuarios.hayUsuarios()) return { usuario: 'abierto', nombre: 'Primer uso', rol: 'admin' };
  const sesion = ctx.sesiones.obtener(tokenDeSesion(req));
  if (!sesion) throw new ErrorHttp(401, 'Inicie sesión para continuar');
  if (opciones.escribir && sesion.rol === 'cliente') throw new ErrorHttp(403, 'Su rol no permite modificar datos');
  if (opciones.admin && sesion.rol !== 'admin') throw new ErrorHttp(403, 'Solo el administrador puede hacer esto');
  return sesion;
}

async function manejarApi(req, res, url, ctx) {
  const { cfg, estado, acciones } = ctx;
  const ruta = url.pathname;
  const metodo = req.method;

  if (metodo === 'GET' && ruta === '/api/salud') {
    return responderJson(req, res, cfg, 200, {
      ok: true,
      version: VERSION,
      hora: new Date().toISOString(),
      entorno: cfg.entorno,
      claveRequerida: Boolean(cfg.tokenApi),
    });
  }

  if (metodo === 'POST' && ruta === '/admin/actions') {
    return manejarAcciones(req, res, cfg, ctx);
  }

  if (metodo === 'GET' && ruta === '/api/sesion/estado') {
    return responderJson(req, res, cfg, 200, { hayUsuarios: ctx.usuarios.hayUsuarios() });
  }

  if (metodo === 'POST' && ruta === '/api/sesion/primer-admin') {
    if (ctx.usuarios.hayUsuarios()) throw new ErrorHttp(409, 'Ya existen usuarios. Inicie sesión.');
    const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
    const creado = ctx.usuarios.crear({ usuario: cuerpo.usuario, clave: cuerpo.clave, nombre: cuerpo.nombre, rol: 'admin' });
    const sesion = ctx.sesiones.crear(creado);
    cookieSesion(res, cfg, sesion.token);
    return responderJson(req, res, cfg, 201, { ...sesion, ...creado });
  }

  if (metodo === 'POST' && ruta === '/api/sesion') {
    const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
    const usuario = String(cuerpo.usuario || '').trim().toLowerCase();
    if (ctx.sesiones.bloqueado(usuario)) {
      throw new ErrorHttp(429, 'Demasiados intentos fallidos. Espere 15 minutos e inténtelo de nuevo.');
    }
    const valido = ctx.usuarios.verificar(usuario, cuerpo.clave);
    if (!valido) {
      ctx.sesiones.registrarFallo(usuario);
      throw new ErrorHttp(401, 'Usuario o contraseña incorrectos');
    }
    ctx.sesiones.limpiarFallos(usuario);
    const sesion = ctx.sesiones.crear(valido);
    cookieSesion(res, cfg, sesion.token);
    return responderJson(req, res, cfg, 200, { ...sesion, ...valido });
  }

  if (metodo === 'GET' && ruta === '/api/sesion') {
    const sesion = autorizar(req, cfg, ctx);
    return responderJson(req, res, cfg, 200, { usuario: sesion.usuario, nombre: sesion.nombre, rol: sesion.rol });
  }

  if (metodo === 'POST' && ruta === '/api/sesion/salir') {
    ctx.sesiones.cerrar(tokenDeSesion(req));
    borrarCookieSesion(res, cfg);
    return responderJson(req, res, cfg, 200, { ok: true });
  }

  if (metodo === 'GET' && ruta === '/api/usuarios') {
    autorizar(req, cfg, ctx, { admin: true });
    return responderJson(req, res, cfg, 200, { usuarios: ctx.usuarios.listar(), roles: ROLES });
  }

  if (metodo === 'POST' && ruta === '/api/usuarios') {
    autorizar(req, cfg, ctx, { admin: true });
    const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
    const creado = ctx.usuarios.crear({ usuario: cuerpo.usuario, clave: cuerpo.clave, nombre: cuerpo.nombre, rol: cuerpo.rol });
    return responderJson(req, res, cfg, 201, { ok: true, usuario: creado });
  }

  if (metodo === 'GET' && ruta === '/api/estado') {
    autorizar(req, cfg, ctx);
    return responderJson(req, res, cfg, 200, { estado: estado.leer() });
  }

  if (metodo === 'PUT' && ruta === '/api/estado') {
    autorizar(req, cfg, ctx, { escribir: true });
    const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
    const obras = estado.guardar(cuerpo);
    return responderJson(req, res, cfg, 200, { ok: true, obras });
  }

  if (metodo === 'POST' && ruta === '/api/accion') {
    autorizar(req, cfg, ctx, { escribir: true });
    const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
    const registro = acciones.registrar(cuerpo);
    return responderJson(req, res, cfg, 200, { ok: true, id: registro.id });
  }

  if (metodo === 'GET' && ruta === '/api/acciones') {
    autorizar(req, cfg, ctx);
    const limite = leerLimite(url.searchParams.get('limite'));
    return responderJson(req, res, cfg, 200, { acciones: acciones.listar(limite) });
  }

  if (metodo === 'POST' && ruta === '/api/avisos/correo') {
    autorizar(req, cfg, ctx, { escribir: true });
    const cuerpo = await leerJson(req, cfg.maxCuerpoBytes);
    if (!configurado(cfg.correo)) {
      throw new ErrorHttp(503, 'El correo no está configurado en el servidor');
    }
    const texto = cuerpo.texto || resumenVencimientos(estado.leer() || { obras: [] }).join('\n') || 'Sin vencimientos próximos.';
    const resultado = await enviarAviso(cfg.correo, cuerpo.asunto || 'VIGIA: vencimientos próximos', texto);
    return responderJson(req, res, cfg, 200, resultado);
  }

  throw new ErrorHttp(404, 'Ruta de API no encontrada');
}

module.exports = { manejarApi, sesionAdmin };
