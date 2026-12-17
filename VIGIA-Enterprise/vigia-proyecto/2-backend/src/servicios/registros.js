'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ErrorHttp } = require('../utilidades/errores');

const PATRON_COLECCION = /^[a-z][a-z0-9_]{2,60}$/;
const MAX_REGISTROS = 5000;
const MAX_REGISTRO_BYTES = 1024 * 1024;

/* Registros de la aplicacion de administracion, agrupados por coleccion. Se guardan en datos/registros.json. */
class ServicioRegistros {
  constructor(datosDir) {
    this.archivo = path.join(datosDir, 'registros.json');
    this.datos = this.cargar();
  }

  cargar() {
    try {
      const contenido = JSON.parse(fs.readFileSync(this.archivo, 'utf8'));
      return contenido && typeof contenido === 'object' ? contenido : {};
    } catch (error) {
      return {};
    }
  }

  guardar() {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    const temporal = `${this.archivo}.tmp`;
    fs.writeFileSync(temporal, JSON.stringify(this.datos));
    fs.renameSync(temporal, this.archivo);
  }

  coleccion(nombre) {
    if (typeof nombre !== 'string' || !PATRON_COLECCION.test(nombre)) {
      throw new ErrorHttp(400, 'Nombre de colección inválido');
    }
    if (!Object.prototype.hasOwnProperty.call(this.datos, nombre)) this.datos[nombre] = [];
    return this.datos[nombre];
  }

  validarValor(valor) {
    if (valor === undefined) throw new ErrorHttp(400, 'Falta el valor del registro');
    if (JSON.stringify(valor).length > MAX_REGISTRO_BYTES) {
      throw new ErrorHttp(400, 'El registro supera 1 MB');
    }
  }

  listar(nombre) {
    return this.coleccion(nombre).map((r) => ({ id: r.id, value: r.value }));
  }

  crear(nombre, valor) {
    const lista = this.coleccion(nombre);
    this.validarValor(valor);
    if (lista.length >= MAX_REGISTROS) throw new ErrorHttp(409, 'La colección alcanzó su límite de registros');
    const id = crypto.randomUUID();
    lista.push({ id, value: valor, actualizado: new Date().toISOString() });
    this.guardar();
    return id;
  }

  reemplazar(nombre, id, valor) {
    const registro = this.coleccion(nombre).find((r) => r.id === id);
    if (!registro) throw new ErrorHttp(404, 'Registro no encontrado');
    this.validarValor(valor);
    registro.value = valor;
    registro.actualizado = new Date().toISOString();
    this.guardar();
  }

  borrar(nombre, id) {
    const lista = this.coleccion(nombre);
    const posicion = lista.findIndex((r) => r.id === id);
    if (posicion < 0) throw new ErrorHttp(404, 'Registro no encontrado');
    lista.splice(posicion, 1);
    this.guardar();
  }
}

module.exports = { ServicioRegistros };
