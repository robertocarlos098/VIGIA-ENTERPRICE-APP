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
