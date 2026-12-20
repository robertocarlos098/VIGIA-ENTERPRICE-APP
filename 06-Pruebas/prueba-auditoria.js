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
