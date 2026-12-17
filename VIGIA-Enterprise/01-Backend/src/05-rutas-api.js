"use strict";
// Rutas de la API que comunica ambas apps.
// Publica:  /api/salud, /api/sesion, /api/estado, /api/accion
// Admin:    POST /admin/actions con records.list/create/replace/delete
//           (el mismo protocolo que ya usa su interfaz, sin tocarla)
// Gestion:  /api/usuarios, /api/estados, /api/contenido/resumen
const crypto = require("crypto");
const seguridad = require("./03-seguridad");
const puente = require("./04-puente-apps");

function responder(res, codigo, objeto, cabeceras) {
  const cuerpo = JSON.stringify(objeto);
  res.writeHead(codigo, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }, cabeceras || {}));
  res.end(cuerpo);
}

function leerCuerpo(req, config) {
  return new Promise(function (resolve, reject) {
    const partes = [];
    let total = 0;
    req.on("data", function (parte) {
      total += parte.length;
      if (total > config.maxCuerpoBytes) {
        reject(Object.assign(new Error("Cuerpo demasiado grande."), { codigo: 413 }));
        req.destroy();
        return;
      }
      partes.push(parte);
    });
    req.on("end", function () {
      const texto = Buffer.concat(partes).toString("utf8");
      if (!texto.trim()) return resolve({});
      try { resolve(JSON.parse(texto)); }
      catch (e) {
        reject(Object.assign(new Error("JSON no valido."), { codigo: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function crearManejadorApi(config, almacen) {
  const intentosLogin = new Map();

  function sesionDe(req) {
    const datos = almacen.datos();
    const autorizacion = String(req.headers.authorization || "");
    const bearer = autorizacion.startsWith("Bearer ")
      ? autorizacion.slice(7).trim() : "";
    const claveApi = String(req.headers["x-vigia-api-key"] || "");
    if (config.apiKeyServicio &&
        (seguridad.comparacionSegura(claveApi, config.apiKeyServicio) ||
         seguridad.comparacionSegura(bearer, config.apiKeyServicio))) {
      return { usuario: "servicio", nombre: "Servicio", rol: "servicio" };
    }
    const token = bearer || seguridad.leerCookie(req, "vigia_sesion");
    const carga = seguridad.verificarToken(config, token);
    if (!carga) return null;
    if (datos.sesionesRevocadas.includes(carga.jti)) return null;
    const usuario = datos.usuarios.find(function (u) { return u.usuario === carga.sub; });
    if (!usuario) return null;
    return {
      usuario: usuario.usuario, nombre: usuario.nombre,
      rol: usuario.rol, jti: carga.jti
    };
  }

  function esAdmin(sesion) {
    return sesion && (sesion.rol === "admin" || sesion.rol === "servicio");
  }

  function datosSesion(sesion, token) {
    return {
      token: token || "",
      usuario: sesion.usuario,
      nombre: sesion.nombre,
      rol: sesion.rol
    };
  }

  function abrirSesion(res, usuario) {
    const token = seguridad.crearToken(config, usuario);
    return {
      cuerpo: datosSesion(usuario, token),
      cabeceras: { "Set-Cookie": seguridad.cookieSesion(config, res.req, token) }
    };
  }

  function validarCuenta(cuerpo, exigirNombre) {
    const usuario = String(cuerpo.usuario || "").trim().toLowerCase();
    const nombre = String(cuerpo.nombre || "").trim();
    const clave = String(cuerpo.clave || "");
    if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) {
      return { error: "Usuario no valido: 3 a 40 caracteres, letras, numeros, punto, guion." };
    }
    if (exigirNombre && !nombre) return { error: "Falta el nombre." };
    if (clave.length < 8) return { error: "La clave debe tener al menos 8 caracteres." };
    return { usuario: usuario, nombre: nombre, clave: clave };
  }

  // Lista de una coleccion del admin, con el puente de la publica aplicado.
  function listarColeccion(datos, coleccion) {
    let puenteados = [];
    if (coleccion === "nexgile_projects") puenteados = puente.proyectosDesdePublica(datos);
    if (coleccion === "nexgile_audit") puenteados = puente.auditoriaDesdePublica(datos);
    if (coleccion === "nexgile_clients") puenteados = puente.clientesDesdeUsuarios(datos);
    const mapa = new Map();
    puenteados.forEach(function (r) { mapa.set(r.id, r); });
    (datos.registros[coleccion] || []).forEach(function (r) {
      if (r.eliminado) mapa.delete(r.id);
      else mapa.set(r.id, { id: r.id, value: r.value });
    });
    return Array.from(mapa.values());
  }

  async function manejarRegistros(req, res, cuerpo) {
    const sesion = sesionDe(req);
    if (config.exigirAuthAdmin && !esAdmin(sesion)) {
      return responder(res, 401, {
        error: "Inicie sesion como administrador para usar el area privada.",
        requiereAcceso: true
      });
    }
    const datos = almacen.datos();
    const accion = String(cuerpo.action || "");
    const args = cuerpo.args || {};
    const coleccion = String(args.collection || "");
    if (!/^nexgile_[a-z_]+$/.test(coleccion)) {
      return responder(res, 400, { error: "Coleccion no valida." });
    }
    if (!Array.isArray(datos.registros[coleccion])) datos.registros[coleccion] = [];
    const lista = datos.registros[coleccion];

    if (accion === "records.list") {
      return responder(res, 200, { data: { records: listarColeccion(datos, coleccion) } });
    }
    if (accion === "records.create") {
      const id = crypto.randomUUID();
      lista.push({ id: id, value: args.value || {}, actualizadoEn: new Date().toISOString() });
      await almacen.guardar();
      return responder(res, 200, { data: { id: id } });
    }
    if (accion === "records.replace") {
      const id = String(args.id || "");
      if (!id) return responder(res, 400, { error: "Falta el id del registro." });
      const existente = lista.find(function (r) { return r.id === id; });
      if (existente) {
        existente.value = args.value || {};
        delete existente.eliminado;
        existente.actualizadoEn = new Date().toISOString();
      } else {
        // Editar un registro que vino por el puente crea su copia del admin.
        lista.push({ id: id, value: args.value || {}, actualizadoEn: new Date().toISOString() });
      }
      await almacen.guardar();
      return responder(res, 200, { data: { id: id } });
    }
    if (accion === "records.delete") {
      const id = String(args.id || "");
      const indice = lista.findIndex(function (r) { return r.id === id; });
      if (indice >= 0 && !id.includes(":")) lista.splice(indice, 1);
      else if (indice >= 0) { lista[indice].eliminado = true; lista[indice].value = null; }
      else lista.push({ id: id, value: null, eliminado: true });
      await almacen.guardar();
      return responder(res, 200, { data: { id: id } });
    }
    return responder(res, 400, { error: "Accion no reconocida: " + accion });
  }

  return async function manejar(req, res, url) {
    const ruta = url.pathname;
    const metodo = req.method;
    const esApi = ruta.startsWith("/api/") || ruta === "/admin/actions" || ruta === "/actions";
    if (!esApi) return false;

    try {
      await almacen.cargar();
    } catch (error) {
      responder(res, 503, { error: "Base de datos no disponible: " + error.message });
      return true;
    }
    const datos = almacen.datos();

    try {
      if (ruta === "/api/salud" && metodo === "GET") {
        responder(res, 200, {
          ok: true,
          servicio: "VIGIA",
          hora: new Date().toISOString(),
          almacenamiento: almacen.modo,
          secretoDefinido: config.secretoDefinido
        });
        return true;
      }

      if (ruta === "/api/sesion/estado" && metodo === "GET") {
        responder(res, 200, { hayUsuarios: datos.usuarios.length > 0 });
        return true;
      }

      if (ruta === "/api/sesion/primer-admin" && metodo === "POST") {
        if (datos.usuarios.length > 0) {
          responder(res, 409, { error: "Ya existe una cuenta. Inicie sesion." });
          return true;
        }
        const cuerpo = await leerCuerpo(req, config);
        const cuenta = validarCuenta(cuerpo, true);
        if (cuenta.error) { responder(res, 400, { error: cuenta.error }); return true; }
        const protegido = seguridad.hashClave(cuenta.clave);
        const usuario = {
          usuario: cuenta.usuario, nombre: cuenta.nombre, rol: "admin",
          sal: protegido.sal, hash: protegido.hash,
          creadoEn: new Date().toISOString()
        };
        datos.usuarios.push(usuario);
        await almacen.guardar();
        const sesion = abrirSesion(res, usuario);
        responder(res, 201, sesion.cuerpo, sesion.cabeceras);
        return true;
      }

      if (ruta === "/api/sesion" && metodo === "POST") {
        const cuerpo = await leerCuerpo(req, config);
        const nombreUsuario = String(cuerpo.usuario || "").trim().toLowerCase();
        const claveIntentos = (req.socket.remoteAddress || "") + ":" + nombreUsuario;
        const ahora = Date.now();
        const intentos = (intentosLogin.get(claveIntentos) || [])
          .filter(function (t) { return ahora - t < 10 * 60 * 1000; });
        if (intentos.length >= 10) {
          responder(res, 429, { error: "Demasiados intentos. Espere unos minutos." });
          return true;
        }
        const usuario = datos.usuarios.find(function (u) { return u.usuario === nombreUsuario; });
        if (!usuario || !seguridad.verificarClave(cuerpo.clave || "", usuario.sal, usuario.hash)) {
          intentos.push(ahora);
          intentosLogin.set(claveIntentos, intentos);
          responder(res, 401, { error: "Usuario o clave incorrectos." });
          return true;
        }
        intentosLogin.delete(claveIntentos);
        const sesion = abrirSesion(res, usuario);
        responder(res, 200, sesion.cuerpo, sesion.cabeceras);
        return true;
      }

      if (ruta === "/api/sesion" && metodo === "GET") {
        const sesion = sesionDe(req);
        if (!sesion) {
          responder(res, 401, {
            error: "Sin sesion.",
            requiereAcceso: config.exigirAuthAdmin,
            hayUsuarios: datos.usuarios.length > 0
          });
          return true;
        }
        responder(res, 200, datosSesion(sesion, ""));
        return true;
      }

      if (ruta === "/api/sesion/salir" && metodo === "POST") {
        const sesion = sesionDe(req);
        if (sesion && sesion.jti) {
          datos.sesionesRevocadas.push(sesion.jti);
          datos.sesionesRevocadas = datos.sesionesRevocadas.slice(-500);
          await almacen.guardar();
        }
        responder(res, 200, { ok: true }, { "Set-Cookie": seguridad.cookieBorrada() });
        return true;
      }

      if (ruta === "/admin/actions" || ruta === "/actions" || ruta === "/api/registros") {
        if (metodo !== "POST") { responder(res, 405, { error: "Metodo no permitido." }); return true; }
        const cuerpo = await leerCuerpo(req, config);
        await manejarRegistros(req, res, cuerpo);
        return true;
      }

      if (ruta === "/api/estado" && metodo === "GET") {
        const sesion = sesionDe(req);
        if (!sesion) { responder(res, 401, { error: "Inicie sesion." }); return true; }
        const solicitado = url.searchParams.get("usuario");
        const dueno = solicitado && esAdmin(sesion) ? solicitado : sesion.usuario;
        const guardado = datos.estados[dueno];
        // Copia profunda: la fusion del puente no debe tocar el estado guardado.
        let estado = guardado
          ? JSON.parse(JSON.stringify(guardado.estado)) : null;
        // Puente de vuelta: proyectos creados en el admin para este cliente
        // aparecen como obras en su area publica.
        if (!solicitado && sesion.rol !== "servicio") {
          const proyectos = listarColeccion(datos, "nexgile_projects")
            .map(function (r) { return r.value; })
            .filter(function (p) {
              return p && p.origen !== "publica" &&
                (p.client === sesion.usuario || p.client === sesion.nombre);
            });
          if (proyectos.length) {
            if (!estado || typeof estado !== "object") {
              estado = { esquema: 2, obras: [], entradas: [], lugares: [] };
            }
            if (!Array.isArray(estado.obras)) estado.obras = [];
            const ids = new Set(estado.obras.map(function (o) { return String(o.id); }));
            proyectos.forEach(function (p) {
              if (!ids.has(String(p.id))) estado.obras.push(puente.proyectoAObra(p));
            });
          }
        }
        responder(res, 200, {
          estado: estado,
          version: guardado ? guardado.version : 0,
          actualizadoEn: guardado ? guardado.actualizadoEn : null
        });
        return true;
      }

      if (ruta === "/api/estado" && metodo === "PUT") {
        const sesion = sesionDe(req);
        if (!sesion) { responder(res, 401, { error: "Inicie sesion para guardar." }); return true; }
        const estado = await leerCuerpo(req, config);
        if (!estado || typeof estado !== "object" || Array.isArray(estado)) {
          responder(res, 400, { error: "El estado debe ser un objeto." });
          return true;
        }
        if (estado.obras !== undefined && !Array.isArray(estado.obras)) {
          responder(res, 400, { error: "estado.obras debe ser una lista." });
          return true;
        }
        const anterior = datos.estados[sesion.usuario];
        const versionCliente = req.headers["x-vigia-version"];
        if (anterior && versionCliente !== undefined &&
            Number(versionCliente) !== anterior.version) {
          responder(res, 409, {
            error: "El servidor tiene una version mas reciente. Cargue los datos del servidor antes de guardar.",
            version: anterior.version
          });
          return true;
        }
        datos.estados[sesion.usuario] = {
          estado: estado,
          version: (anterior ? anterior.version : 0) + 1,
          actualizadoEn: new Date().toISOString()
        };
        await almacen.guardar();
        responder(res, 200, {
          ok: true,
          version: datos.estados[sesion.usuario].version,
          obras: Array.isArray(estado.obras) ? estado.obras.length : 0
        });
        return true;
      }

      if (ruta === "/api/accion" && metodo === "POST") {
        const sesion = sesionDe(req);
        if (!sesion) { responder(res, 401, { error: "Inicie sesion." }); return true; }
        const cuerpo = await leerCuerpo(req, config);
        datos.acciones.push({
          id: crypto.randomUUID(),
          usuario: sesion.usuario,
          accion: String(cuerpo.accion || "").slice(0, 120),
          detalle: cuerpo.detalle && typeof cuerpo.detalle === "object" ? cuerpo.detalle : {},
          pagina: String(cuerpo.pagina || "").slice(0, 60),
          hora: cuerpo.hora || new Date().toISOString()
        });
        datos.acciones = datos.acciones.slice(-2000);
        await almacen.guardar();
        responder(res, 200, { ok: true });
        return true;
      }

      if (ruta === "/api/usuarios" && metodo === "GET") {
        const sesion = sesionDe(req);
        if (!esAdmin(sesion)) { responder(res, 403, { error: "Solo administrador." }); return true; }
        responder(res, 200, {
          usuarios: datos.usuarios.map(function (u) {
            return { usuario: u.usuario, nombre: u.nombre, rol: u.rol, creadoEn: u.creadoEn };
          })
        });
        return true;
      }

      if (ruta === "/api/usuarios" && metodo === "POST") {
        const sesion = sesionDe(req);
        if (!esAdmin(sesion)) { responder(res, 403, { error: "Solo administrador." }); return true; }
        const cuerpo = await leerCuerpo(req, config);
        const cuenta = validarCuenta(cuerpo, true);
        if (cuenta.error) { responder(res, 400, { error: cuenta.error }); return true; }
        if (datos.usuarios.some(function (u) { return u.usuario === cuenta.usuario; })) {
          responder(res, 409, { error: "Ese usuario ya existe." });
          return true;
        }
        const protegido = seguridad.hashClave(cuenta.clave);
        const usuario = {
          usuario: cuenta.usuario, nombre: cuenta.nombre,
          rol: cuerpo.rol === "admin" ? "admin" : "cliente",
          sal: protegido.sal, hash: protegido.hash,
          creadoEn: new Date().toISOString()
        };
        datos.usuarios.push(usuario);
        await almacen.guardar();
        responder(res, 201, {
          usuario: usuario.usuario, nombre: usuario.nombre, rol: usuario.rol
        });
        return true;
      }

      if (ruta === "/api/estados" && metodo === "GET") {
        const sesion = sesionDe(req);
        if (!esAdmin(sesion)) { responder(res, 403, { error: "Solo administrador." }); return true; }
        responder(res, 200, {
          estados: Object.keys(datos.estados).map(function (usuario) {
            const g = datos.estados[usuario];
            return {
              usuario: usuario,
              version: g.version,
              actualizadoEn: g.actualizadoEn,
              obras: g.estado && Array.isArray(g.estado.obras) ? g.estado.obras.length : 0
            };
          })
        });
        return true;
      }

      if (ruta === "/api/contenido/resumen" && metodo === "GET") {
        const sesion = sesionDe(req);
        if (!esAdmin(sesion)) { responder(res, 403, { error: "Solo administrador." }); return true; }
        const colecciones = {};
        Object.keys(datos.registros).forEach(function (nombre) {
          colecciones[nombre] = listarColeccion(datos, nombre).length;
        });
        responder(res, 200, {
          usuarios: datos.usuarios.length,
          clientes: datos.usuarios.filter(function (u) { return u.rol === "cliente"; }).length,
          estadosGuardados: Object.keys(datos.estados).length,
          proyectosEnAdmin: listarColeccion(datos, "nexgile_projects").length,
          accionesRegistradas: datos.acciones.length,
          colecciones: colecciones,
          almacenamiento: almacen.modo
        });
        return true;
      }

      responder(res, 404, { error: "Ruta de API no encontrada: " + metodo + " " + ruta });
      return true;
    } catch (error) {
      responder(res, error.codigo || 500, { error: error.message || "Error interno." });
      return true;
    }
  };
}

module.exports = { crearManejadorApi };
