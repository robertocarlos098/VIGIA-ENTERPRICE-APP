'use strict';

const fs = require('fs');
const path = require('path');
const { validarEstado } = require('../utilidades/validar');
const crypto = require('crypto');
const { ErrorHttp } = require('../utilidades/errores');

const VERSION_ESQUEMA = 2;
const RESPALDOS_A_CONSERVAR = 30;

/* Migraciones de la estructura de datos, en orden. Cada una lleva de una versión a la siguiente. */
const MIGRACIONES = {
  1: (estado) => {
    if (!Array.isArray(estado.lugares)) estado.lugares = [];
    return estado;
  },
};

function migrar(estado) {
  let version = Number(estado.esquema) || 1;
  while (version < VERSION_ESQUEMA) {
    estado = MIGRACIONES[version](estado);
    version += 1;
  }
  estado.esquema = VERSION_ESQUEMA;
  return estado;
}

/* La bitácora es un registro legal: no se pueden borrar ni cambiar entradas ya guardadas. */
function verificarBitacora(anterior, nuevo) {
  if (!anterior || !Array.isArray(anterior.entradas)) return;
  const nuevas = new Map((nuevo.entradas || []).map((e) => [e.id, JSON.stringify(e)]));
  for (const entrada of anterior.entradas) {
    if (!nuevas.has(entrada.id)) {
      throw new ErrorHttp(409, 'La bitácora legal no permite eliminar entradas');
    }
    if (nuevas.get(entrada.id) !== JSON.stringify(entrada)) {
      throw new ErrorHttp(409, 'La bitácora legal no permite modificar entradas ya registradas');
    }
  }
}

/* La cadena de firmas se verifica en el servidor: cada entrada firmada debe coincidir con su contenido y con la anterior. */
function verificarCadena(estado) {
  let previo = 'INICIO';
  for (const entrada of estado.entradas || []) {
    if (!entrada || !entrada.hash) continue;
    const copia = { ...entrada };
    delete copia.hash;
    if (copia.hashAnterior !== previo) {
      throw new ErrorHttp(409, 'La cadena de firmas de la bitácora no es válida');
    }
    const esperado = crypto.createHash('sha256').update(JSON.stringify(copia), 'utf8').digest('hex');
    if (esperado !== entrada.hash) {
      throw new ErrorHttp(409, 'Una entrada de la bitácora fue alterada');
    }
    previo = entrada.hash;
  }
}

class ServicioEstado {
  constructor(cfg) {
    this.directorio = cfg.datosDir;
    this.respaldosDir = path.join(cfg.datosDir, 'respaldos');
    fs.mkdirSync(cfg.datosDir, { recursive: true });
    this.archivo = path.join(cfg.datosDir, 'estado.json');
  }

  leer() {
    if (!fs.existsSync(this.archivo)) return null;
    return migrar(JSON.parse(fs.readFileSync(this.archivo, 'utf8')));
  }

  guardar(entrante) {
    validarEstado(entrante);
    const anterior = this.leer();
    verificarBitacora(anterior, entrante);
    verificarCadena(entrante);
    const estado = migrar(entrante);
    this.respaldarSiCorresponde();
    const temporal = `${this.archivo}.${process.pid}.tmp`;
    fs.writeFileSync(temporal, JSON.stringify(estado));
    fs.renameSync(temporal, this.archivo);
    return estado.obras.length;
  }

  /* Una copia por día, conservando las últimas 30. Se hace antes de cada escritura del día. */
  respaldarSiCorresponde() {
    if (!fs.existsSync(this.archivo)) return;
    fs.mkdirSync(this.respaldosDir, { recursive: true });
    const hoy = new Date().toISOString().slice(0, 10);
    const destino = path.join(this.respaldosDir, `estado-${hoy}.json`);
    if (!fs.existsSync(destino)) fs.copyFileSync(this.archivo, destino);
    const copias = fs
      .readdirSync(this.respaldosDir)
      .filter((n) => /^estado-\d{4}-\d{2}-\d{2}\.json$/.test(n))
      .sort();
    copias.slice(0, Math.max(0, copias.length - RESPALDOS_A_CONSERVAR)).forEach((n) => {
      fs.unlinkSync(path.join(this.respaldosDir, n));
    });
  }
}

module.exports = { ServicioEstado, migrar, verificarBitacora, verificarCadena };
