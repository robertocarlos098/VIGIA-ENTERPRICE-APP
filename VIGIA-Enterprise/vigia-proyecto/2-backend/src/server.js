'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { cargarConfig } = require('./config');
const { ErrorHttp } = require('./utilidades/errores');
const { cabecerasCors, responderJson } = require('./utilidades/http');
const { manejarApi, sesionAdmin } = require('./rutas/api');
const { ServicioRegistros } = require('./servicios/registros');
const { ServicioEstado } = require('./servicios/estado');
const { ServicioAcciones } = require('./servicios/acciones');
const { ServicioUsuarios } = require('./servicios/usuarios');
const { ServicioSesiones } = require('./servicios/sesiones');

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function responderTexto(res, codigo, mensaje) {
  res.writeHead(codigo, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(mensaje);
}

function servirEstatico(req, res, url, cfg) {
  let ruta = decodeURIComponent(url.pathname);
  if (ruta.endsWith('/')) ruta += 'index.html';
  const base = path.resolve(cfg.frontendDir);
  const archivo = path.resolve(base, '.' + ruta);
  if (archivo !== base && !archivo.startsWith(base + path.sep)) {
    throw new ErrorHttp(403, 'Acceso denegado');
  }
  if (!fs.existsSync(archivo) || !fs.statSync(archivo).isFile()) {
    throw new ErrorHttp(404, 'No encontrado');
  }
  const extension = path.extname(archivo).toLowerCase();
  const cacheable = ['.html', '.js', '.css'].includes(extension);
  res.writeHead(200, {
    'Content-Type': TIPOS[extension] || 'application/octet-stream',
    'Cache-Control': cacheable ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(archivo).pipe(res);
}

function crearServidor(cfg = cargarConfig()) {
  const ctx = {
    cfg,
    estado: new ServicioEstado(cfg),
    acciones: new ServicioAcciones(cfg),
    usuarios: new ServicioUsuarios(cfg.datosDir),
    sesiones: new ServicioSesiones(),
    registros: new ServicioRegistros(cfg.datosDir),
  };
  if (cfg.adminInicial && !ctx.usuarios.hayUsuarios()) {
    ctx.usuarios.crear({ usuario: cfg.adminInicial.usuario, clave: cfg.adminInicial.clave, nombre: 'Administrador', rol: 'admin' });
  }

  return http.createServer(async (req, res) => {
    const esApi = req.url.startsWith('/api/') || req.url.split('?')[0] === '/admin/actions';
    try {
      if (req.method === 'OPTIONS') {
        cabecerasCors(req, res, cfg);
        res.writeHead(204);
        return res.end();
      }
      const url = new URL(req.url, 'http://localhost');
      if (esApi) return await manejarApi(req, res, url, ctx);
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new ErrorHttp(405, 'Método no permitido');
      }
      if (url.pathname === '/admin') {
        res.writeHead(301, { Location: '/admin/' });
        return res.end();
      }
      if (url.pathname.startsWith('/admin/') && !sesionAdmin(req, cfg, ctx)) {
        res.writeHead(302, { Location: '/' });
        return res.end();
      }
      return servirEstatico(req, res, url, cfg);
    } catch (error) {
      const codigo = error instanceof ErrorHttp ? error.codigo : 500;
      if (codigo === 500) console.error('Error interno:', error);
      const mensaje = error instanceof ErrorHttp ? error.message : 'Error interno del servidor';
      if (esApi) return responderJson(req, res, cfg, codigo, { ok: false, error: mensaje });
      return responderTexto(res, codigo, mensaje);
    }
  });
}

if (require.main === module) {
  const cfg = cargarConfig();
  const servidor = crearServidor(cfg);
  servidor.listen(cfg.puerto, () => {
    console.log(`VIGIA escuchando en el puerto ${cfg.puerto} (entorno ${cfg.entorno})`);
  });
  process.on('SIGTERM', () => servidor.close(() => process.exit(0)));
}

module.exports = { crearServidor };
