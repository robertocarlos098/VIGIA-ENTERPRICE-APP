"use strict";
// Puente entre las dos apps. La publica trabaja con obras dentro de su
// estado; el admin trabaja con proyectos en colecciones. Este modulo
// traduce en los dos sentidos para que lo que entra por una app se vea
// en la otra, sin cambiar la interfaz de ninguna.

function numero(valor) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

function obraAProyecto(obra, propietario) {
  return {
    id: String(obra.id),
    name: obra.name || "Obra sin nombre",
    client: propietario.nombre || propietario.usuario,
    budget: numero(obra.presupuesto),
    spent: numero(obra.gastado),
    progress: numero(obra.avance),
    phase: obra.estado || "Ejecucion",
    region: obra.zone || "",
    status: obra.archivada ? "done" : "on-track",
    manager: obra.responsable || obra.resp || "",
    team: numero(obra.personasPrevistas) || 1,
    deadline: obra.cronoEntrega || "",
    start: obra.cronoInicio || "",
    location: obra.zone || "",
    published: !obra.archivada,
    photoNote: Array.isArray(obra.fotos) ? obra.fotos.length + " fotos" : "",
    origen: "publica",
    propietario: propietario.usuario
  };
}

function proyectoAObra(proyecto) {
  return {
    id: String(proyecto.id),
    name: proyecto.name || "Proyecto sin nombre",
    zone: proyecto.region || proyecto.location || "",
    estado: proyecto.phase || "",
    avance: numero(proyecto.progress),
    presupuesto: numero(proyecto.budget),
    gastado: numero(proyecto.spent),
    responsable: proyecto.manager || "",
    personasPrevistas: numero(proyecto.team) || 1,
    cronoInicio: proyecto.start || "",
    cronoEntrega: proyecto.deadline || "",
    archivada: proyecto.status === "done",
    fotos: [],
    evidencias: [],
    equipos: [],
    herramientas: [],
    almacen: [],
    notas: [],
    origen: "admin"
  };
}

// Proyectos que vienen de las obras guardadas por cada usuario en la publica.
// El id de registro lleva el propietario para no mezclar clientes.
function proyectosDesdePublica(datos) {
  const salida = [];
  Object.keys(datos.estados).forEach(function (usuario) {
    const guardado = datos.estados[usuario];
    const estado = guardado && guardado.estado;
    if (!estado || !Array.isArray(estado.obras)) return;
    const dueno = datos.usuarios.find(function (u) { return u.usuario === usuario; }) ||
      { usuario: usuario, nombre: usuario };
    estado.obras.forEach(function (obra) {
      if (!obra || !obra.id) return;
      salida.push({
        id: "publica:" + usuario + ":" + obra.id,
        value: obraAProyecto(obra, dueno)
      });
    });
  });
  return salida;
}

// Acciones registradas por la publica, en el formato de auditoria del admin.
function auditoriaDesdePublica(datos) {
  return datos.acciones.slice(-300).map(function (accion) {
    return {
      id: "publica:" + accion.id,
      value: {
        id: accion.id,
        time: String(accion.hora || "").slice(0, 16).replace("T", " "),
        user: accion.usuario || "",
        module: "Area publica",
        action: accion.accion || "",
        detail: accion.detalle && accion.detalle.boton
          ? String(accion.detalle.boton) : "",
        result: "Exitoso"
      }
    };
  });
}

// Usuarios reales del sistema, en el formato de clientes del admin.
function clientesDesdeUsuarios(datos) {
  return datos.usuarios
    .filter(function (u) { return u.rol !== "admin"; })
    .map(function (u) {
      return {
        id: "usuario:" + u.usuario,
        value: {
          id: u.usuario,
          name: u.nombre || u.usuario,
          client: u.nombre || u.usuario,
          email: "",
          phone: "",
          status: "Activo",
          origen: "cuenta"
        }
      };
    });
}

module.exports = {
  obraAProyecto, proyectoAObra,
  proyectosDesdePublica, auditoriaDesdePublica, clientesDesdeUsuarios
};
