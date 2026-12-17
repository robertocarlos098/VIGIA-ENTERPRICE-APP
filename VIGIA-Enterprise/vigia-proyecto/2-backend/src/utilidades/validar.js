'use strict';

const { ErrorHttp } = require('./errores');

const REGEX_ACCION = /^[a-z][a-z0-9_]{1,63}$/;
const MAX_OBRAS = 2000;
const MAX_DETALLE_CARACTERES = 20000;

function esObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

const { errorDeEsquema } = require('./esquema');

function validarEstado(estado) {
  if (!esObjeto(estado)) throw new ErrorHttp(400, 'El estado debe ser un objeto');
  const errorEsquema = errorDeEsquema(estado);
  if (errorEsquema) throw new ErrorHttp(400, errorEsquema);
  if (!Array.isArray(estado.obras)) throw new ErrorHttp(400, 'El estado debe incluir la lista "obras"');
  if (estado.obras.length > MAX_OBRAS) throw new ErrorHttp(400, 'Demasiadas obras');
  estado.obras.forEach((obra, i) => {
    if (!esObjeto(obra)) throw new ErrorHttp(400, `Obra ${i + 1}: formato inválido`);
    if (typeof obra.id !== 'string' || !obra.id || obra.id.length > 64) {
      throw new ErrorHttp(400, `Obra ${i + 1}: id inválido`);
    }
    if (typeof obra.name !== 'string' || obra.name.length > 200) {
      throw new ErrorHttp(400, `Obra ${i + 1}: nombre inválido`);
    }
  });
  ['lugares', 'entradas'].forEach((clave) => {
    if (estado[clave] !== undefined && !Array.isArray(estado[clave])) {
      throw new ErrorHttp(400, `"${clave}" debe ser una lista`);
    }
  });
  return estado;
}

function validarAccion(datos) {
  if (!esObjeto(datos)) throw new ErrorHttp(400, 'La acción debe ser un objeto');
  if (typeof datos.accion !== 'string' || !REGEX_ACCION.test(datos.accion)) {
    throw new ErrorHttp(400, 'Nombre de acción inválido');
  }
  if (datos.detalle !== undefined) {
    if (!esObjeto(datos.detalle)) throw new ErrorHttp(400, 'El detalle debe ser un objeto');
    if (JSON.stringify(datos.detalle).length > MAX_DETALLE_CARACTERES) {
      throw new ErrorHttp(400, 'El detalle es demasiado grande');
    }
  }
  if (datos.pagina !== undefined && (typeof datos.pagina !== 'string' || datos.pagina.length > 40)) {
    throw new ErrorHttp(400, 'Página inválida');
  }
  if (datos.hora !== undefined && (typeof datos.hora !== 'string' || datos.hora.length > 40)) {
    throw new ErrorHttp(400, 'Hora inválida');
  }
  return {
    accion: datos.accion,
    detalle: datos.detalle || {},
    pagina: datos.pagina || 'VIGIA',
    hora: datos.hora || null,
  };
}

module.exports = { validarEstado, validarAccion };
