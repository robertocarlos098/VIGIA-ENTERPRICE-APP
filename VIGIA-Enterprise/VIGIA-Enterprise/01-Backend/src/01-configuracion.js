"use strict";
// Configuracion central del backend.
// Todas las variables de entorno se leen aqui, en un solo sitio.
// En Render se definen en el panel Environment. En local pueden ir en
// 04-Env/.env, archivo que nunca se sube a GitHub.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const RAIZ = path.resolve(__dirname, "..", "..");

function cargarEnvLocal() {
  const archivo = path.join(RAIZ, "04-Env", ".env");
  let texto;
  try { texto = fs.readFileSync(archivo, "utf8"); } catch (e) { return; }
  texto.split(/\r?\n/).forEach(function (linea) {
    const limpia = linea.trim();
    if (!limpia || limpia.charAt(0) === "#") return;
    const corte = limpia.indexOf("=");
    if (corte < 1) return;
    const nombre = limpia.slice(0, corte).trim();
    let valor = limpia.slice(corte + 1).trim();
    if ((valor.startsWith('"') && valor.endsWith('"')) ||
        (valor.startsWith("'") && valor.endsWith("'"))) {
      valor = valor.slice(1, -1);
    }
    if (process.env[nombre] === undefined) process.env[nombre] = valor;
  });
}

function lista(valor) {
  return String(valor || "").split(",").map(function (v) { return v.trim(); })
    .filter(Boolean);
}

function configuracion() {
  cargarEnvLocal();
  const secreto = process.env.JWT_SECRET || "";
  return {
    raiz: RAIZ,
    entorno: process.env.NODE_ENV || "development",
    puerto: Number(process.env.PORT || 3000),
    host: process.env.HOST || "0.0.0.0",
    // Si falta el secreto se genera uno temporal: las sesiones se cierran
    // al reiniciar. En produccion debe venir de las variables de entorno.
    secretoSesion: secreto || crypto.randomBytes(32).toString("hex"),
    secretoDefinido: Boolean(secreto),
    horasSesion: Number(process.env.SESION_HORAS || 12),
    origenesPermitidos: lista(process.env.CORS_ORIGIN),
    supabaseUrl: String(process.env.SUPABASE_URL || "").replace(/\/+$/, ""),
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
    apiKeyServicio: process.env.VIGIA_API_KEY || "",
    carpetaDatos: process.env.DATA_DIR
      ? path.resolve(process.env.DATA_DIR)
      : path.join(RAIZ, "01-Backend", "datos"),
    maxCuerpoBytes: Math.max(1, Number(process.env.MAX_BODY_MB || 25)) * 1024 * 1024,
    exigirAuthAdmin: String(process.env.REQUIRE_ADMIN_AUTH || "true") !== "false",
    carpetaPublica: path.join(RAIZ, "02-Frontend", "01-Publica"),
    carpetaAdmin: path.join(RAIZ, "02-Frontend", "02-Admin"),
    carpetaCompartido: path.join(RAIZ, "02-Frontend", "03-Compartido")
  };
}

module.exports = { configuracion };
