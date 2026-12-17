'use strict';

const { ErrorHttp } = require('./errores');

function cabecerasCors(req, res, cfg) {
  const origen = req.headers.origin;
  if (cfg.origenesPermitidos.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origen && cfg.origenesPermitidos.includes(origen)) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

function responderJson(req, res, cfg, codigo, cuerpo) {
  cabecerasCors(req, res, cfg);
  res.writeHead(codigo, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(cuerpo));
}

function leerCuerpo(req, maximo) {
  return new Promise((resolver, rechazar) => {
    let total = 0;
    let excedido = false;
    const partes = [];
    req.on('data', (fragmento) => {
      if (excedido) return;
      total += fragmento.length;
      if (total > maximo) {
        excedido = true;
        rechazar(new ErrorHttp(413, 'El contenido supera el tamaño permitido'));
        req.resume();
        return;
      }
      partes.push(fragmento);
    });
    req.on('end', () => {
      if (!excedido) resolver(Buffer.concat(partes).toString('utf8'));
    });
    req.on('error', rechazar);
  });
}

async function leerJson(req, maximo) {
  const texto = await leerCuerpo(req, maximo);
  if (!texto.trim()) throw new ErrorHttp(400, 'Falta el cuerpo JSON');
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErrorHttp(400, 'JSON inválido');
  }
}

module.exports = { cabecerasCors, responderJson, leerJson };
