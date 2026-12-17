"use strict";
// Pruebas de integracion reales: levantan el servidor con datos temporales
// y recorren el flujo completo publica -> backend -> admin -> publica.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { configuracion } = require("../01-Backend/src/01-configuracion");
const { crearServidor } = require("../01-Backend/src/06-servidor");

const http = require("http");

function peticion(base, metodo, ruta, cuerpo, cabeceras) {
  return new Promise(function (resolve, reject) {
    const destino = new URL(base + ruta);
    const texto = cuerpo === undefined ? null : JSON.stringify(cuerpo);
    const req = http.request(destino, {
      method: metodo,
      headers: Object.assign(
        { "Content-Type": "application/json" }, cabeceras || {})
    }, function (res) {
      const partes = [];
      res.on("data", function (parte) { partes.push(parte); });
      res.on("end", function () {
        resolve({
          codigo: res.statusCode,
          texto: Buffer.concat(partes).toString("utf8"),
          cabeceras: res.headers
        });
      });
    });
    req.on("error", reject);
    if (texto) req.write(texto);
    req.end();
  });
}

async function pedir(base, metodo, ruta, cuerpo, cabeceras) {
  const r = await peticion(base, metodo, ruta, cuerpo, cabeceras);
  let datos = {};
  try { datos = JSON.parse(r.texto || "{}"); } catch (e) { datos = {}; }
  return {
    codigo: r.codigo,
    datos: datos,
    cabeceras: { get: function (nombre) { return r.cabeceras[nombre.toLowerCase()]; } }
  };
}

async function principal() {
  const carpetaTemporal = fs.mkdtempSync(path.join(os.tmpdir(), "vigia-pruebas-"));
  const config = configuracion();
  config.puerto = 0;
  config.carpetaDatos = carpetaTemporal;
  config.supabaseUrl = "";
  config.supabaseServiceKey = "";
  config.secretoSesion = "secreto-solo-para-pruebas";
  config.apiKeyServicio = "clave-servicio-pruebas";
  const servidor = crearServidor(config);
  await new Promise(function (resolve) { servidor.listen(0, "127.0.0.1", resolve); });
  const base = "http://127.0.0.1:" + servidor.address().port;

  try {
    let r = await pedir(base, "GET", "/api/salud");
    assert.strictEqual(r.codigo, 200);
    assert.strictEqual(r.datos.ok, true);
    console.log("OK salud");

    r = await pedir(base, "GET", "/api/sesion/estado");
    assert.strictEqual(r.datos.hayUsuarios, false);

    // El admin sin sesion no puede leer registros.
    r = await pedir(base, "POST", "/admin/actions",
      { action: "records.list", args: { collection: "nexgile_projects" } });
    assert.strictEqual(r.codigo, 401);
    console.log("OK admin protegido sin sesion");

    r = await pedir(base, "POST", "/api/sesion/primer-admin",
      { usuario: "admin", nombre: "Administrador", clave: "clave-segura-1" });
    assert.strictEqual(r.codigo, 201);
    const tokenAdmin = r.datos.token;
    assert.ok(tokenAdmin);
    assert.ok(String(r.cabeceras.get("set-cookie") || "").includes("HttpOnly"));
    const authAdmin = { Authorization: "Bearer " + tokenAdmin };
    console.log("OK primer administrador");

    r = await pedir(base, "POST", "/api/sesion/primer-admin",
      { usuario: "otro", nombre: "Otro", clave: "clave-segura-2" });
    assert.strictEqual(r.codigo, 409);

    // El administrador crea la cuenta del cliente.
    r = await pedir(base, "POST", "/api/usuarios",
      { usuario: "cliente1", nombre: "Cliente Uno", clave: "clave-cliente-1", rol: "cliente" },
      authAdmin);
    assert.strictEqual(r.codigo, 201);
    console.log("OK cuenta de cliente creada por admin");

    r = await pedir(base, "POST", "/api/sesion",
      { usuario: "cliente1", clave: "clave-incorrecta" });
    assert.strictEqual(r.codigo, 401);

    r = await pedir(base, "POST", "/api/sesion",
      { usuario: "cliente1", clave: "clave-cliente-1" });
    assert.strictEqual(r.codigo, 200);
    const authCliente = { Authorization: "Bearer " + r.datos.token };
    console.log("OK inicio de sesion del cliente");

    // La publica guarda su estado con una obra.
    const estado = {
      esquema: 2,
      obras: [{
        id: "o-prueba-1", name: "Edificio Central", zone: "La Romana",
        estado: "Ejecucion", avance: 40, presupuesto: 1000000,
        cronoEntrega: "2027-06-30", fotos: [], evidencias: [],
        equipos: [], herramientas: [], almacen: [], notas: []
      }],
      entradas: [], lugares: []
    };
    r = await pedir(base, "PUT", "/api/estado", estado, authCliente);
    assert.strictEqual(r.codigo, 200);
    assert.strictEqual(r.datos.obras, 1);
    console.log("OK publica guarda estado");

    r = await pedir(base, "POST", "/api/accion",
      { accion: "guardar_obra", detalle: { boton: "Guardar" }, pagina: "VIGIA" },
      authCliente);
    assert.strictEqual(r.codigo, 200);

    // El admin ve esa obra como proyecto, sin haberla creado en el admin.
    r = await pedir(base, "POST", "/admin/actions",
      { action: "records.list", args: { collection: "nexgile_projects" } }, authAdmin);
    assert.strictEqual(r.codigo, 200);
    const proyectos = r.datos.data.records;
    assert.strictEqual(proyectos.length, 1);
    assert.strictEqual(proyectos[0].value.name, "Edificio Central");
    assert.strictEqual(proyectos[0].value.client, "Cliente Uno");
    assert.strictEqual(proyectos[0].value.progress, 40);
    console.log("OK puente publica -> admin");

    // El admin ve la accion del cliente en su auditoria.
    r = await pedir(base, "POST", "/admin/actions",
      { action: "records.list", args: { collection: "nexgile_audit" } }, authAdmin);
    assert.ok(r.datos.data.records.some(function (x) {
      return x.value.action === "guardar_obra";
    }));
    console.log("OK auditoria compartida");

    // El admin crea un proyecto para el cliente.
    r = await pedir(base, "POST", "/admin/actions", {
      action: "records.create",
      args: {
        collection: "nexgile_projects",
        value: {
          id: "P-admin-1", name: "Puente Norte", client: "cliente1",
          budget: 500000, spent: 0, progress: 5, phase: "Diseno",
          region: "La Romana", status: "on-track", manager: "",
          team: 3, deadline: "2027-12-31"
        }
      }
    }, authAdmin);
    assert.strictEqual(r.codigo, 200);
    assert.ok(r.datos.data.id);
    console.log("OK admin crea proyecto");

    // La publica del cliente recibe ese proyecto como obra.
    r = await pedir(base, "GET", "/api/estado", undefined, authCliente);
    assert.strictEqual(r.codigo, 200);
    const nombres = r.datos.estado.obras.map(function (o) { return o.name; });
    assert.ok(nombres.includes("Edificio Central"));
    assert.ok(nombres.includes("Puente Norte"));
    console.log("OK puente admin -> publica");

    // Aislamiento: otro cliente no ve el estado del primero.
    await pedir(base, "POST", "/api/usuarios",
      { usuario: "cliente2", nombre: "Cliente Dos", clave: "clave-cliente-2" }, authAdmin);
    r = await pedir(base, "POST", "/api/sesion",
      { usuario: "cliente2", clave: "clave-cliente-2" });
    const authCliente2 = { Authorization: "Bearer " + r.datos.token };
    r = await pedir(base, "GET", "/api/estado", undefined, authCliente2);
    assert.strictEqual(r.datos.estado, null);
    console.log("OK aislamiento entre clientes");

    // Resumen de contenido y API key de servicio, solo en backend.
    r = await pedir(base, "GET", "/api/contenido/resumen", undefined,
      { "X-Vigia-Api-Key": "clave-servicio-pruebas" });
    assert.strictEqual(r.codigo, 200);
    assert.strictEqual(r.datos.proyectosEnAdmin, 2);
    console.log("OK resumen de contenido con API key de servicio");

    // Las dos interfaces se sirven sin cambiar su apariencia.
    let pagina = await peticion(base, "GET", "/publica/");
    assert.strictEqual(pagina.codigo, 200);
    assert.ok(pagina.texto.includes("VIGIA"));
    pagina = await peticion(base, "GET", "/admin/");
    assert.strictEqual(pagina.codigo, 200);
    console.log("OK ambas interfaces servidas");

    console.log("Todas las pruebas pasaron.");
  } finally {
    servidor.close();
    fs.rmSync(carpetaTemporal, { recursive: true, force: true });
  }
}

principal().catch(function (error) {
  console.error("Prueba fallida:", error.message);
  process.exit(1);
});
