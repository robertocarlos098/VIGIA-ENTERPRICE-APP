'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { ErrorHttp } = require('../utilidades/errores');

const ROLES = ['admin', 'residente', 'supervisor', 'cliente'];
const CLAVE_MINIMA = 8;
const PATRON_USUARIO = /^[a-z0-9._-]{3,40}$/;
const PARAMETROS_SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/* Cifra una clave con scrypt y una sal aleatoria. Nunca se guarda la clave en texto plano. */
function cifrarClave(clave) {
  const sal = crypto.randomBytes(16);
  const derivada = crypto.scryptSync(clave, sal, 64, PARAMETROS_SCRYPT);
  return `scrypt$${sal.toString('hex')}$${derivada.toString('hex')}`;
}

function verificarClave(clave, guardada) {
  const partes = String(guardada || '').split('$');
  if (partes.length !== 3 || partes[0] !== 'scrypt') {
    crypto.scryptSync(clave, 'sal-de-relleno', 64, PARAMETROS_SCRYPT);
    return false;
  }
  const sal = Buffer.from(partes[1], 'hex');
  const esperada = Buffer.from(partes[2], 'hex');
  const obtenida = crypto.scryptSync(clave, sal, esperada.length, PARAMETROS_SCRYPT);
  return obtenida.length === esperada.length && crypto.timingSafeEqual(obtenida, esperada);
}

class ServicioUsuarios {
  constructor(datosDir) {
    this.archivo = path.join(datosDir, 'usuarios.json');
    this.lista = this.cargar();
  }

  cargar() {
    try {
      const contenido = JSON.parse(fs.readFileSync(this.archivo, 'utf8'));
      return Array.isArray(contenido.usuarios) ? contenido.usuarios : [];
    } catch (error) {
      return [];
    }
  }

  guardar() {
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    const temporal = `${this.archivo}.tmp`;
    fs.writeFileSync(temporal, JSON.stringify({ usuarios: this.lista }, null, 2));
    fs.renameSync(temporal, this.archivo);
  }

  hayUsuarios() {
    return this.lista.length > 0;
  }

  buscar(usuario) {
    return this.lista.find((u) => u.usuario === String(usuario || '').toLowerCase()) || null;
  }

  crear({ usuario, clave, nombre, rol }) {
    const nombreUsuario = String(usuario || '').trim().toLowerCase();
    if (!PATRON_USUARIO.test(nombreUsuario)) {
      throw new ErrorHttp(400, 'El usuario debe tener entre 3 y 40 letras, números, puntos, guiones o guiones bajos');
    }
    if (typeof clave !== 'string' || clave.length < CLAVE_MINIMA) {
      throw new ErrorHttp(400, `La contraseña debe tener al menos ${CLAVE_MINIMA} caracteres`);
    }
    if (!ROLES.includes(rol)) {
      throw new ErrorHttp(400, `El rol debe ser uno de: ${ROLES.join(', ')}`);
    }
    if (this.buscar(nombreUsuario)) {
      throw new ErrorHttp(409, 'Ya existe un usuario con ese nombre');
    }
    const registro = {
      usuario: nombreUsuario,
      nombre: String(nombre || nombreUsuario).trim().slice(0, 120),
      rol,
      clave: cifrarClave(clave),
      creado: new Date().toISOString(),
    };
    this.lista.push(registro);
    this.guardar();
    return this.publico(registro);
  }

  verificar(usuario, clave) {
    const registro = this.buscar(usuario);
    const valida = verificarClave(String(clave || ''), registro ? registro.clave : null);
    return registro && valida ? this.publico(registro) : null;
  }

  publico(registro) {
    return { usuario: registro.usuario, nombre: registro.nombre, rol: registro.rol, creado: registro.creado };
  }

  listar() {
    return this.lista.map((u) => this.publico(u));
  }
}

module.exports = { ServicioUsuarios, ROLES, CLAVE_MINIMA };
