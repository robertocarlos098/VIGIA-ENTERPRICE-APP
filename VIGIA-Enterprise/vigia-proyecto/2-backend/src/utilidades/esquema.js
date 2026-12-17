'use strict';

const Ajv = require('ajv');

const ajv = new Ajv({ allErrors: false, strict: false });

/* Estructura minima de un estado. Los campos adicionales se permiten para no romper datos existentes. */
const esquemaEstado = {
  type: 'object',
  required: ['obras'],
  properties: {
    esquema: { type: 'integer', minimum: 1 },
    obras: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'name'],
        properties: {
          id: { type: 'string', minLength: 1, maxLength: 64 },
          name: { type: 'string', minLength: 1, maxLength: 200 },
        },
      },
    },
    lugares: { type: 'array', items: { type: 'object', required: ['id', 'nombre'] } },
    entradas: {
      type: 'array',
      items: { type: 'object', required: ['id', 'fecha'], properties: { id: { type: 'string' }, fecha: { type: 'string' } } },
    },
  },
};

const validarEsquema = ajv.compile(esquemaEstado);

function errorDeEsquema(estado) {
  if (validarEsquema(estado)) return null;
  const error = validarEsquema.errors[0];
  const ruta = error.instancePath || '(raíz)';
  return `Estructura de datos inválida en ${ruta}: ${error.message}`;
}

module.exports = { errorDeEsquema, esquemaEstado };
