'use strict';

const crypto = require('crypto');

function tokenValido(req, cfg) {
  if (!cfg.tokenApi) return true;
  const cabecera = req.headers.authorization || '';
  const coincidencia = /^Bearer\s+(.+)$/.exec(cabecera);
  if (!coincidencia) return false;
  const recibido = Buffer.from(coincidencia[1]);
  const esperado = Buffer.from(cfg.tokenApi);
  return recibido.length === esperado.length && crypto.timingSafeEqual(recibido, esperado);
}

module.exports = { tokenValido };
