"use strict";
// Almacen de datos del backend. Dos modos reales, misma interfaz:
// 1. Supabase PostgreSQL, si SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY estan
//    definidas en el backend. La clave de servicio nunca sale del servidor.
//    Tabla necesaria: ver 05-Content/01-base-datos-supabase.sql
// 2. Archivo JSON local, para desarrollo y pruebas. En Render el disco es
//    temporal, por eso en produccion se debe usar Supabase.
const fs = require("fs");
const path = require("path");

function datosVacios() {
  return {
    usuarios: [],
    estados: {},
    acciones: [],
    registros: {},
    sesionesRevocadas: []
  };
}

function normalizar(datos) {
  const base = datosVacios();
  if (!datos || typeof datos !== "object") return base;
  if (Array.isArray(datos.usuarios)) base.usuarios = datos.usuarios;
  if (datos.estados && typeof datos.estados === "object") base.estados = datos.estados;
  if (Array.isArray(datos.acciones)) base.acciones = datos.acciones;
  if (datos.registros && typeof datos.registros === "object") base.registros = datos.registros;
  if (Array.isArray(datos.sesionesRevocadas)) base.sesionesRevocadas = datos.sesionesRevocadas;
  return base;
}

function crearAlmacen(config) {
  const usaSupabase = Boolean(config.supabaseUrl && config.supabaseServiceKey);
  const archivo = path.join(config.carpetaDatos, "vigia-datos.json");
  let datos = null;
  let carga = null;
  let colaGuardado = Promise.resolve();

  function cabecerasSupabase() {
    const cabeceras = {
      apikey: config.supabaseServiceKey,
      "Content-Type": "application/json"
    };
    // Las claves nuevas sb_secret_ van solo en apikey. Solo la clave
    // antigua service_role, que es un JWT y empieza con eyJ, va tambien
    // en Authorization: Bearer.
    if (config.supabaseServiceKey.startsWith("eyJ")) {
      cabeceras.Authorization = "Bearer " + config.supabaseServiceKey;
    }
    return cabeceras;
  }

  async function cargarSupabase() {
    const url = config.supabaseUrl +
      "/rest/v1/vigia_datos?id=eq.principal&select=datos";
    const respuesta = await fetch(url, { headers: cabecerasSupabase() });
    if (!respuesta.ok) {
      const detalle = (await respuesta.text()).slice(0, 300);
      console.error("Error leyendo Supabase:", respuesta.status, detalle);
      throw new Error("Supabase respondio " + respuesta.status +
        " al leer vigia_datos. " + detalle);
    }
    const filas = await respuesta.json();
    if (Array.isArray(filas) && filas.length && filas[0].datos) {
      return normalizar(filas[0].datos);
    }
    return datosVacios();
  }

  async function guardarSupabase() {
    const respuesta = await fetch(config.supabaseUrl + "/rest/v1/vigia_datos", {
      method: "POST",
      headers: Object.assign(cabecerasSupabase(), {
        Prefer: "resolution=merge-duplicates"
      }),
      body: JSON.stringify([{
        id: "principal",
        datos: datos,
        actualizado_en: new Date().toISOString()
      }])
    });
    if (!respuesta.ok) {
      const detalle = (await respuesta.text()).slice(0, 300);
      console.error("Error guardando en Supabase:", respuesta.status, detalle);
      throw new Error("Supabase respondio " + respuesta.status +
        " al guardar. " + detalle);
    }
  }

  function cargarArchivo() {
    try {
      return normalizar(JSON.parse(fs.readFileSync(archivo, "utf8")));
    } catch (e) {
      return datosVacios();
    }
  }

  function guardarArchivo() {
    fs.mkdirSync(config.carpetaDatos, { recursive: true });
    const temporal = archivo + ".tmp";
    fs.writeFileSync(temporal, JSON.stringify(datos), "utf8");
    fs.renameSync(temporal, archivo);
  }

  return {
    modo: usaSupabase ? "supabase" : "archivo-local",
    async cargar() {
      if (datos) return datos;
      if (!carga) {
        carga = (usaSupabase ? cargarSupabase() : Promise.resolve(cargarArchivo()))
          .then(function (cargados) { datos = cargados; return datos; })
          .catch(function (error) { carga = null; throw error; });
      }
      return carga;
    },
    datos() {
      if (!datos) throw new Error("La base de datos aun no esta cargada.");
      return datos;
    },
    // Guarda despues de cada cambio. Las escrituras van en cola, una a una,
    // para que dos peticiones a la vez no se pisen.
    guardar() {
      colaGuardado = colaGuardado.then(function () {
        return usaSupabase ? guardarSupabase() : guardarArchivo();
      });
      return colaGuardado;
    }
  };
}

module.exports = { crearAlmacen, datosVacios };
