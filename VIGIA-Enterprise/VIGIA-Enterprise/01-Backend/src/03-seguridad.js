"use strict";
// Seguridad: claves con scrypt, token de sesion firmado con HMAC,
// cookie HttpOnly y comparacion en tiempo constante para la API key.
const crypto = require("crypto");

function hashClave(clave) {
  const sal = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(clave), sal, 64).toString("hex");
  return { sal: sal, hash: hash };
}

function verificarClave(clave, sal, hashGuardado) {
  if (!sal || !hashGuardado) return false;
  const calculado = crypto.scryptSync(String(clave), sal, 64);
  const guardado = Buffer.from(hashGuardado, "hex");
  return calculado.length === guardado.length &&
    crypto.timingSafeEqual(calculado, guardado);
}

function base64url(texto) {
  return Buffer.from(texto, "utf8").toString("base64url");
}

function crearToken(config, usuario) {
  const ahora = Math.floor(Date.now() / 1000);
  const carga = {
    sub: usuario.usuario,
    nombre: usuario.nombre,
    rol: usuario.rol,
    iat: ahora,
    exp: ahora + config.horasSesion * 3600,
    jti: crypto.randomUUID()
  };
  const cabecera = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const cuerpo = base64url(JSON.stringify(carga));
  const firma = crypto.createHmac("sha256", config.secretoSesion)
    .update(cabecera + "." + cuerpo).digest("base64url");
  return cabecera + "." + cuerpo + "." + firma;
}

function verificarToken(config, token) {
  if (!token || typeof token !== "string") return null;
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  const firmaEsperada = crypto.createHmac("sha256", config.secretoSesion)
    .update(partes[0] + "." + partes[1]).digest();
  let firmaRecibida;
  try { firmaRecibida = Buffer.from(partes[2], "base64url"); } catch (e) { return null; }
  if (firmaRecibida.length !== firmaEsperada.length ||
      !crypto.timingSafeEqual(firmaRecibida, firmaEsperada)) return null;
  let carga;
  try { carga = JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8")); }
  catch (e) { return null; }
  if (!carga.sub || !carga.exp || carga.exp < Math.floor(Date.now() / 1000)) return null;
  return carga;
}

function comparacionSegura(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function leerCookie(req, nombre) {
  const crudo = req.headers.cookie || "";
  const partes = crudo.split(";");
  for (const parte of partes) {
    const corte = parte.indexOf("=");
    if (corte < 1) continue;
    if (parte.slice(0, corte).trim() === nombre) {
      return decodeURIComponent(parte.slice(corte + 1).trim());
    }
  }
  return "";
}

function cookieSesion(config, req, token) {
  const seguro = config.entorno === "production" ||
    String(req.headers["x-forwarded-proto"] || "").includes("https");
  const partes = [
    "vigia_sesion=" + encodeURIComponent(token),
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=" + config.horasSesion * 3600
  ];
  if (seguro) partes.push("Secure");
  return partes.join("; ");
}

function cookieBorrada() {
  return "vigia_sesion=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";
}

module.exports = {
  hashClave, verificarClave, crearToken, verificarToken,
  comparacionSegura, leerCookie, cookieSesion, cookieBorrada
};
