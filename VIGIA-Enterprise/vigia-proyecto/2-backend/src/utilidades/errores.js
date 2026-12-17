'use strict';

class ErrorHttp extends Error {
  constructor(codigo, mensaje) {
    super(mensaje);
    this.name = 'ErrorHttp';
    this.codigo = codigo;
  }
}

module.exports = { ErrorHttp };
