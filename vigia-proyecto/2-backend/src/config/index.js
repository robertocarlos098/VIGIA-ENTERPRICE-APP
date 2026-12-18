'use strict';

const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..', '..');
const CLAVE_MIN = 16;

function leerEntero(valor, defecto, minimo, maximo, nombre) {
  if (valor === undefined || valor === '') return defecto;
  const n = Number(valor);
  if (!Number.isInteger(n) || n < minimo || n > maximo) {
    throw new Error(`${nombre} debe ser un entero entre ${minimo} y ${maximo}`);
  }
  return n;
}

function cargarConfig(entorno = process.env) {
  const claveApi = (entorno.API_TOKEN || '').trim();
  if (claveApi && claveApi.length < CLAVE_MIN) {
    throw new Error(`API_TOKEN debe tener al menos ${CLAVE_MIN} caracteres`);
  }
  return Object.freeze({
    entorno: entorno.NODE_ENV || 'development',
    puerto: leerEntero(entorno.PORT, 3000, 1, 65535, 'PORT'),
    datosDir: path.resolve(entorno.DATA_DIR || path.join(RAIZ, 'datos')),
    frontendDir: entorno.FRONTEND_DIR ? path.resolve(entorno.FRONTEND_DIR) : path.join(RAIZ, '1-frontend'),
    origenesPermitidos: (entorno.CORS_ORIGINS || '*')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    maxCuerpoBytes: leerEntero(entorno.MAX_BODY_MB, 60, 1, 200, 'MAX_BODY_MB') * 1024 * 1024,
    tokenApi: claveApi || null,
    adminInicial: (entorno.ADMIN_USUARIO && entorno.ADMIN_CLAVE)
      ? { usuario: entorno.ADMIN_USUARIO.trim(), clave: entorno.ADMIN_CLAVE }
      : null,
    correo: {
      host: (entorno.SMTP_HOST || '').trim(),
      puerto: leerEntero(entorno.SMTP_PORT, 587, 1, 65535, 'SMTP_PORT'),
      usuario: (entorno.SMTP_USUARIO || '').trim(),
      clave: entorno.SMTP_CLAVE || '',
      remitente: (entorno.SMTP_REMITENTE || '').trim(),
      destinatarios: (entorno.SMTP_DESTINATARIOS || '').split(',').map((s) => s.trim()).filter(Boolean),
    },
  });
}

module.exports = { cargarConfig, RAIZ };
