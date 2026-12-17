// Puente de sesion del admin. No cambia la interfaz.
// 1. Adjunta el token de sesion, si existe, a las llamadas de datos del admin.
// 2. Si no hay sesion de administrador, envia a la pantalla de acceso existente
//    en la app publica, que es donde se crea el primer administrador.
(function () {
  "use strict";
  var fetchOriginal = window.fetch.bind(window);

  function esLlamadaDeDatos(entrada) {
    var url = typeof entrada === "string" ? entrada : (entrada && entrada.url) || "";
    return /(^|\/)actions(\?|$)/.test(url);
  }

  window.fetch = function (entrada, opciones) {
    if (!esLlamadaDeDatos(entrada)) return fetchOriginal(entrada, opciones);
    var copia = Object.assign({}, opciones || {});
    copia.credentials = "same-origin";
    var cabeceras = new Headers(copia.headers || {});
    try {
      var token = sessionStorage.getItem("vigia-sesion");
      if (token && !cabeceras.has("Authorization")) {
        cabeceras.set("Authorization", "Bearer " + token);
      }
    } catch (e) { /* sin sessionStorage se usa la cookie de sesion */ }
    copia.headers = cabeceras;
    return fetchOriginal(entrada, copia);
  };

  function revisarSesion() {
    var cabeceras = {};
    try {
      var token = sessionStorage.getItem("vigia-sesion");
      if (token) cabeceras.Authorization = "Bearer " + token;
    } catch (e) { /* se revisa solo con cookie */ }
    fetchOriginal("/api/sesion", { headers: cabeceras, credentials: "same-origin" })
      .then(function (r) {
        if (r.ok) return null;
        return r.json().catch(function () { return {}; }).then(function (datos) {
          if (datos && datos.requiereAcceso === false) return;
          window.location.replace("/publica/");
        });
      })
      .catch(function () { /* sin red no se redirige: el admin mostrara su estado */ });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", revisarSesion);
  } else {
    revisarSesion();
  }
})();
