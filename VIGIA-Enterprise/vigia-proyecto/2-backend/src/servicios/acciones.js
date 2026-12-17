'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validarAccion } = require('../utilidades/validar');

class ServicioAcciones {
  constructor(cfg) {
    fs.mkdirSync(cfg.datosDir, { recursive: true });
    this.archivo = path.join(cfg.datosDir, 'acciones.jsonl');
  }

  registrar(datos) {
    const accion = validarAccion(datos);
    const registro = {
      id: crypto.randomUUID(),
      recibida: new Date().toISOString(),
      ...accion,
    };
    fs.appendFileSync(this.archivo, JSON.stringify(registro) + '\n');
    return registro;
  }

  listar(limite) {
    if (!fs.existsSync(this.archivo)) return [];
    return fs
      .readFileSync(this.archivo, 'utf8')
      .split('\n')
      .filter(Boolean)
      .slice(-limite)
      .map((linea) => {
        try {
          return JSON.parse(linea);
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .reverse();
  }
}

module.exports = { ServicioAcciones };
