"use strict";
// Servidor unico: sirve el frontend publica, el frontend admin y la API
// en el mismo dominio. Asi ambas apps se comunican sin claves en el
// navegador y sin problemas de CORS. Si el frontend se separa a otro
// dominio, se autoriza ese origen con la variable CORS_ORIGIN.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { configuracion } = require("./01-configuracion");
const { crearAlmacen } = require("./02-base-datos");
const { crearManejadorApi } = require("./05-rutas-api");

const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json"
};

function aplicarCors(config, req, res) {
  const origen = req.headers.origin;
  if (!origen) return;
  if (config.origenesPermitidos.includes(origen)) {
    res.setHeader("Access-Control-Allow-Origin", origen);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers",
      "Content-Type, Authorization, X-Vigia-Api-Key, X-Vigia-Version");
    res.setHeader("Vary", "Origin");
  }
}

function servirArchivo(res, carpeta, rutaRelativa) {
  const destino = path.normalize(path.join(carpeta, rutaRelativa));
  if (!destino.startsWith(path.normalize(carpeta))) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Ruta no permitida.");
    return;
  }
  fs.readFile(destino, function (error, contenido) {
    if (error) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("No encontrado.");
      return;
    }
    res.writeHead(200, {
      "Content-Type": TIPOS[path.extname(destino).toLowerCase()] ||
        "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    res.end(contenido);
  });
}

function crearServidor(config) {
  const almacen = crearAlmacen(config);
  const manejarApi = crearManejadorApi(config, almacen);

  const servidor = http.createServer(async function (req, res) {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    aplicarCors(config, req, res);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    let url;
    try { url = new URL(req.url, "http://localhost"); }
    catch (e) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Direccion no valida.");
      return;
    }
    const ruta = decodeURIComponent(url.pathname);

    if (await manejarApi(req, res, url)) return;

    if (ruta === "/" || ruta === "/publica") {
      res.writeHead(302, { Location: "/publica/" });
      res.end();
      return;
    }
    if (ruta === "/admin") {
      res.writeHead(302, { Location: "/admin/" });
      res.end();
      return;
    }
    if (ruta === "/publica/" || ruta === "/publica/index.html") {
      servirArchivo(res, config.carpetaPublica, "index.html");
      return;
    }
    if (ruta === "/admin/" || ruta === "/admin/index.html") {
      servirArchivo(res, config.carpetaAdmin, "index.html");
      return;
    }
    if (ruta.startsWith("/03-Compartido/")) {
      servirArchivo(res, config.carpetaCompartido,
        ruta.slice("/03-Compartido/".length));
      return;
    }
    // La publica y el admin piden su configuracion compartida con ruta
    // relativa ../03-Compartido/... desde /publica/ y /admin/.
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("No encontrado.");
  });

  servidor.almacen = almacen;
  return servidor;
}

if (require.main === module) {
  const config = configuracion();
  const servidor = crearServidor(config);
  servidor.listen(config.puerto, config.host, function () {
    console.log("VIGIA escuchando en puerto " + config.puerto);
    console.log("Area publica: /publica/   Area admin: /admin/   API: /api/salud");
    console.log("Almacenamiento: " + servidor.almacen.modo);
    if (!config.secretoDefinido) {
      console.log("Aviso: JWT_SECRET no definido. Las sesiones se cierran al reiniciar.");
    }
    if (servidor.almacen.modo === "archivo-local" && config.entorno === "production") {
      console.log("Aviso: sin Supabase, los datos quedan en disco temporal. " +
        "Definir SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY en el backend.");
    }
  });
}

module.exports = { crearServidor };
