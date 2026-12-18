'use strict';

const crypto = require('crypto');

const DURACION_MS = 12 * 60 * 60 * 1000;
const MAX_FALLOS = 5;
const BLOQUEO_MS = 15 * 60 * 1000;

/* Sesiones en memoria: un reinicio del servidor cierra todas las sesiones. */
class ServicioSesiones {
  constructor(duracionMs = DURACION_MS) {
    this.duracion = duracionMs;
    this.sesiones = new Map();
    this.fallos = new Map();
  }

  crear(usuario) {
    const token = crypto.randomBytes(32).toString('base64url');
    const expira = Date.now() + this.duracion;
    this.sesiones.set(token, { usuario: usuario.usuario, nombre: usuario.nombre, rol: usuario.rol, expira });
    this.limpiar();
    return { token, expira: new Date(expira).toISOString() };
  }

  obtener(token) {
    if (!token) return null;
    const sesion = this.sesiones.get(token);
    if (!sesion) return null;
    if (sesion.expira < Date.now()) {
      this.sesiones.delete(token);
      return null;
    }
    return sesion;
  }

  cerrar(token) {
    this.sesiones.delete(token);
  }

  limpiar() {
    const ahora = Date.now();
    for (const [token, sesion] of this.sesiones) {
      if (sesion.expira < ahora) this.sesiones.delete(token);
    }
  }

  /* Bloquea temporalmente un usuario tras varios intentos fallidos. */
  bloqueado(usuario) {
    const registro = this.fallos.get(usuario);
    if (!registro) return false;
    if (registro.hasta && registro.hasta > Date.now()) return true;
    if (registro.hasta && registro.hasta <= Date.now()) this.fallos.delete(usuario);
    return false;
  }

  registrarFallo(usuario) {
    const registro = this.fallos.get(usuario) || { n: 0, hasta: 0 };
    registro.n += 1;
    if (registro.n >= MAX_FALLOS) registro.hasta = Date.now() + BLOQUEO_MS;
    this.fallos.set(usuario, registro);
  }

  limpiarFallos(usuario) {
    this.fallos.delete(usuario);
  }
}

module.exports = { ServicioSesiones, MAX_FALLOS };
