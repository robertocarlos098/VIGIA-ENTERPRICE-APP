"use strict";
/* Auditoria de pantalla: al hacer scroll no debe verse codigo. */
const fs = require("fs");
const path = require("path");
const assert = require("assert");
function textoVisible(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}
const SOSPECHOSO = [
  /function\s*\(/, /=>/, /document\./, /window\./, /addEventListener/,
  /\bvar\s+[A-Za-z_$]/, /\bconst\s+[A-Za-z_$]/, /console\./,
  /querySelector/, /innerHTML/, /vigia-plan-basica/, /SheetJS/
];
for (const ruta of [
  "02-Frontend/01-Publica/index.html",
  "02-Frontend/02-Privada/index.html"
]) {
  const html = fs.readFileSync(path.join(__dirname, "..", ruta), "utf8");
  const visible = textoVisible(html);
  for (const patron of SOSPECHOSO) {
    const m = visible.match(patron);
    assert.ok(!m, ruta + ": codigo visible -> " +
      (m ? visible.slice(Math.max(0, m.index - 60), m.index + 80) : ""));
  }
  assert.ok(html.trimEnd().endsWith("</html>"), ruta + ": no termina en </html>");
  assert.strictEqual((html.match(/<script\b/g) || []).length,
    (html.match(/<\/script>/g) || []).length, ruta + ": script sin cerrar");
  console.log("OK sin codigo visible:", ruta);
}
const publica = fs.readFileSync(
  path.join(__dirname, "..", "02-Frontend/01-Publica/index.html"), "utf8");
assert.ok(publica.includes('var Wm="</body></html>";'),
  "la cadena interna de la libreria Excel esta rota");
const posPlan = publica.indexOf("vigia-plan-basica");
assert.ok(posPlan > 0 && posPlan < publica.lastIndexOf("</body>"),
  "el script del plan no esta antes del cierre real");
assert.strictEqual(posPlan, publica.lastIndexOf("vigia-plan-basica"),
  "el script del plan esta duplicado");
console.log("OK auditoria: scroll sin codigo, libreria intacta, plan al final.");

/* Scroll limpio (2.5.4): una sola seccion nueva, cero capas viejas
   una encima de otra, y cierres de calle en GPS intactos. */
for (const id of ["vigia-scroll", "gps-cierre-css", "vigia-gps-cierres"]) {
  assert.strictEqual(publica.split('id="' + id + '"').length - 1, 1,
    id + " debe existir una sola vez");
}
for (const idViejo of ["vigia-scroll-estable", "vigia-suavidad-premium",
    "vigia-scroll-fluido", "vigia-estabilidad-final"]) {
  assert.ok(!publica.includes(idViejo),
    "capa vieja de scroll todavia presente: " + idViejo);
}
assert.ok(!publica.includes("scroll-behavior:smooth"),
  "el scroll suave viejo congela la pagina");
assert.ok(!publica.includes("setInterval(desbloquear"),
  "el desbloqueo cada segundo debe estar fuera");
for (const regla of [
  "html{scroll-behavior:auto",
  "overscroll-behavior:contain",
  "-webkit-overflow-scrolling:touch",
  "@media (prefers-reduced-motion:reduce)",
  ".gps-cierre-barrera",
  "@keyframes gps-cierre-flujo"
]) {
  assert.ok(publica.includes(regla), "falta regla de suavidad: " + regla);
}
assert.ok(publica.includes(
  "x.tipo==='Cierre de calle' && (x.estado==='Activo' || x.estado==='Programado')"),
  "la barrera GPS debe salir solo de cierres activos o programados");
assert.ok(!publica.includes("x.estado==='Retirado')"),
  "un cierre retirado no debe pintarse en el GPS");
assert.ok(publica.includes("marcador.bindTooltip(esc(titulo)"),
  "la calle del cierre debe escaparse antes de pintarse");
assert.ok(publica.includes("interactive:false"),
  "el area del cierre no debe bloquear los toques del mapa");
assert.ok(publica.includes(
  "window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintarCierres])"),
  "los cierres deben repintarse con cada render de la app");
const paquete = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
const servidor = fs.readFileSync(path.join(__dirname, "..", "01-Backend/server.js"), "utf8");
assert.ok(servidor.includes(paquete.version),
  "la version del servidor y package.json deben coincidir");
console.log("OK auditoria 2.5.4: scroll limpio en una seccion y cierres GPS reales.");

/* Auditoria 3.1.5.8.0T: offline-first y cierres de seguridad. */
const servidorT = fs.readFileSync(path.join(__dirname, "..", "01-Backend/server.js"), "utf8");
const privadaT = fs.readFileSync(path.join(__dirname, "..", "02-Frontend/02-Privada/index.html"), "utf8");
const clienteT = fs.readFileSync(path.join(__dirname, "..", "02-Frontend/04-Cliente/index.html"), "utf8");
const swT = fs.readFileSync(path.join(__dirname, "..", "02-Frontend/03-Compartido/service-worker.js"), "utf8");
assert.ok(!publica.includes("bit-estado-f"), "chip de bitacora apunta a un id inexistente");
assert.ok(publica.includes("estado.value='Todos'"), "chip Todas debe limpiar a Todos");
assert.ok(!publica.includes("-webkit-overflow-scrolling:touch}overflow-x:auto"),
  "CSS vi-horas con llave de mas");
assert.ok(publica.includes("eventId:'ev'") && publica.includes("epochMs:epoch") &&
  publica.includes("synced:false"), "cola offline-first sin eventId/epoch/synced");
assert.ok(publica.includes("__vigiaMiPosicion") && publica.includes("maximumAge:5000"), "GPS sin buffer de lecturas");
assert.ok(servidorT.includes("admin-clave-fallida"), "clave admin sin limite de fuerza bruta");
assert.ok(servidorT.includes("vigia_origen: 'registro-publico'") &&
  servidorT.includes("origen !== 'registro-publico'"),
  "registro publico podria crear un admin");
assert.ok(!servidorT.includes("|| 'vigia-fotos'"), "secreto de fotos con literal conocido");
assert.ok(servidorT.includes("accion->>'eventId'"), "acciones sin deduplicar por eventId");
assert.ok(privadaT.includes("sandbox=\"\"") && privadaT.includes("urlSegura"),
  "admin sin sandbox/urlSegura");
assert.ok(clienteT.includes('name="referrer" content="no-referrer"') &&
  clienteT.includes("history.replaceState"), "portal clienteT expone el token");
assert.ok(swT.includes("cache.put(url.pathname"), "SW guarda otra ruta como portada");
console.log("OK auditoria T: offline-first, GPS con buffer y cierres.");

/* Regresion U: /api/version no puede tumbar la entrada ni entrar dos apps. */
assert.ok(servidorT.includes("cacheLeerHtml"),
  "leerHtml comparte caja con servirHtml y envenena la entrada");
assert.ok(servidorT.includes("!enCache.buffer"),
  "servirHtml no se protege de una cache incompleta");
assert.ok(swT.includes("self.skipWaiting()"),
  "el service worker nuevo sigue esperando boton");
assert.ok(swT.includes("ESPERA_RED_MS"),
  "sin carrera unica red/copia, la vieja entra y luego sube la nueva");
assert.ok(!publica.includes("return reg.update();"),
  "reg.update() forzado en cada entrada");
assert.ok(publica.includes("inicioRevisionActualizacion>60000"),
  "el aviso de actualizacion sale en la primera entrada");
console.log("OK regresion U: una sola entrada, sin 500 tras /api/version.");

/* Regresion 518: el SW no borra la copia vieja antes de pasarla a la
   nueva, precarga la portada y el portal cliente no recibe montos. */
assert.ok(swT.includes("copiaVieja"), "SW borra la copia vieja y deja blanco sin red");
assert.ok(swT.includes("esPrivada"), "SW sin respaldo offline para el admin");
assert.ok(!servidorT.includes("valor: parseMonto(obra.monto)"),
  "portal cliente recibe el monto de la obra");
assert.ok(!clienteT.includes("Valor de la obra"),
  "portal cliente muestra el valor de la obra");
console.log("OK regresion 518: offline sin blanco y cliente sin montos.");

/* Regresion 519: tarjetas PC compactas, Ajustes alineado con su marco,
   campana pequena y guia automatica una vez, sin boton en el menu,
   en VIGIA y en la parte del cliente. */
assert.ok(publica.includes("@media(min-width:901px)"), "sin tarjetas PC compactas");
assert.ok(publica.includes(".resumen-grid{width:min(960px,100%);max-width:960px"),
  "tarjetas PC siguen alargadas a 1040");
assert.ok(publica.includes(".head{justify-content:space-between!important;width:min(960px,100%)"),
  "Ajustes alejado del marco de las tarjetas");
assert.ok(publica.includes("#vigia-campana{width:40px;min-width:40px;height:40px"),
  "circunferencia de la campana grande otra vez");
assert.ok(!publica.includes("btn.id='guia-ia-btn'"),
  "boton Guia volvio al menu");
assert.ok(publica.includes("guiaAutoProgramada"),
  "guia de VIGIA no sale sola una vez al cliente nuevo");
assert.ok(clienteT.includes("vigia-guia-cliente"),
  "parte del cliente sin guia automatica");
assert.ok(clienteT.includes("vigia-guia-cliente:"),
  "guia del cliente no recuerda que ya salio");
console.log("OK regresion 519: tarjetas compactas, campana pequena y guia automatica.");
