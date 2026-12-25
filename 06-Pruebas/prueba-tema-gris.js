'use strict';
/* Tema gris premium 3.1.5.8.0X: solo tema, sin quitar funciones.
   Oscuro gris muy oscuro, claro con letras oscuras, mapa segun el
   tema, sesion de obra con icono y acceso un poco mas pequeno. */
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const raiz = path.join(__dirname, '..');
const publica = fs.readFileSync(
  path.join(raiz, '02-Frontend', '01-Publica', 'index.html'), 'utf8');

assert.ok(publica.includes('id="vigia-tema-gris-premium"'), 'modulo de tema presente');
assert.strictEqual(publica.split('id="vigia-tema-gris-premium"').length - 1, 1,
  'modulo de tema una sola vez');
assert.ok(publica.includes('--vigia-superficie:#1e1e20'), 'oscuro gris muy oscuro');
assert.ok(publica.includes('background-color:#111113'), 'fondo oscuro gris');
assert.ok(publica.includes('body:not(.dark):not(.alto-contraste){\n  --vigia-texto:#171717'),
  'claro con letras oscuras');
assert.ok(publica.includes('.gps-herramientas button,') &&
  publica.includes('.leaflet-bar a,') &&
  publica.includes('.leaflet-popup-content-wrapper'),
  'botones del mapa segun el tema');
assert.ok(publica.includes('#mf-title::before'), 'icono en la sesion de obra');
assert.ok(publica.includes('#m-fotos .btn,#m-fotos label.btn'),
  'botones de obra coherentes');
assert.ok(publica.includes('#vigia-login .vl-panel{width:min(322px,100%)'),
  'acceso un poco mas pequeno');
assert.ok(publica.includes('width:min(306px,100%)'), 'acceso pequeno en movil');
assert.ok(/var VERSION_APP='\d+\.\d+\.\d+UI';/.test(publica), 'version actual');
/* Lo que ya funcionaba sigue ahi. */
for (const marca of ['id="m-fotos"', 'id="gps-map"', 'data-sesacc="evidencia"',
  'id="mf-file"', 'id="vl-entrar"', 'vigia-ia-viva-cliente',
  'tocar no marca azul']) {
  assert.ok(publica.includes(marca), 'sigue presente: ' + marca);
}
const privada = fs.readFileSync(
  path.join(raiz, '02-Frontend', '02-Privada', 'index.html'), 'utf8');
const cliente = fs.readFileSync(
  path.join(raiz, '02-Frontend', '04-Cliente', 'index.html'), 'utf8');
assert.ok(publica.includes('id="vigia-obra-perfil-h"'), 'modulo obra/perfil H');
assert.ok(publica.includes('.card .menu-btn{\n  width:38px'),
  'tres puntos pequenos');
assert.ok(publica.includes('.card .cap .u{\n  color:var(--vigia-texto)'),
  'ubicacion con letra del resto');
assert.ok(publica.includes('.card .fotos-abrir,'),
  'Abrir sesion con letra del resto');
assert.ok(publica.includes('#m-ajustes .ajustes-nav-btn:hover'),
  'perfil sin silueta al pasar el cursor');
assert.ok(privada.includes('id="vigia-admin-tema-h"'), 'admin tema H');
assert.ok(cliente.includes('id="vigia-cliente-tema-h"'), 'cliente tema H');
assert.ok(cliente.includes('prefers-color-scheme:dark'), 'cliente oscuro gris');
assert.ok(!publica.includes('vigia-botones-fluidos-i'),
  'capa I quitada, sin codigo sobre codigo');
assert.ok(!publica.includes('vigia-botones-fluidos-j'),
  'capa J quitada, sin codigo sobre codigo');
assert.ok(publica.includes('id="vigia-filas-fluidas-k"'), 'codigo nuevo K');
assert.ok(publica.includes('--vigia-fila-fondo:transparent'),
  'variable nueva de fila');
assert.ok(publica.includes('--vigia-fila-cursor:transparent'),
  'variable nueva de cursor');
assert.ok(publica.includes('--vigia-gps-estado-fondo:#28282b'),
  'variable nueva estado GPS oscuro');
assert.ok(publica.includes('height:24px;min-height:24px'),
  'codigo y estado misma altura exacta');
assert.ok(!publica.includes('.ajustes-item.abierto>.ajustes-nav-btn{background:#'),
  'fila abierta sin fondo viejo');
assert.ok(privada.includes('id="vigia-admin-filas-k"'), 'admin codigo nuevo K');
assert.ok(cliente.includes('id="vigia-cliente-filas-k"'), 'cliente codigo nuevo K');
assert.ok(!publica.includes('transition:background-color .18s'),
  'sin transicion de color general, tema inmediato');
assert.ok(!publica.includes('transition:background-color .16s'),
  'sin transicion de color en botones');
assert.ok(publica.indexOf('aplicarAjustes();\n    guardarAjustes();') > 0,
  'el tema se pinta antes de guardar');
assert.ok(publica.includes('icoCamara') && publica.includes('Abrir obra'), 'camara y Abrir obra');
assert.ok(!publica.includes('>Abrir sesión</span>'), 'ya no dice Abrir sesion');
assert.ok(publica.includes('height:24px;min-height:24px'), 'codigo y estado misma altura');
assert.ok(publica.includes('icoMenu') && publica.includes('icoFoto'), 'menu y foto con icono');
assert.ok(publica.includes('font-family:inherit;box-sizing:border-box'), 'codigo y estado misma letra');
assert.ok(publica.includes('if(!objetivo) fijarObjetivo(objetivoInicial(),true);'),
  'boton clima actualizar con funcion');
assert.ok(publica.includes('setTimeout(function(){ btnActualizar.disabled=false; },13000);'),
  'boton clima nunca queda deshabilitado');
assert.ok(publica.includes('id="vigia-menus-perfil-s"'), 'menus perfil S');
assert.ok(!publica.includes('@media(max-width:520px){\n  .resumen-grid{grid-template-columns:repeat(2,1fr);gap:8px}\n  .resumen-card{padding:11px 12px}\n  .resumen-titulo{font-size:11.5px}\n  .resumen-numero{font-size:23px}\n  .gps .gmap{height:280px;min-height:280px}\n}\n<style id="gps-localizador-premium">'), 'acomodo-normal cierra');
assert.ok(publica.includes('</style>\n<style id="gps-localizador-premium">'), 'cierre antes de gps premium');
assert.ok(publica.includes('.menu-lista{\n  z-index:80'), 'menu tarjeta z-index');
assert.ok(publica.includes('body.fondo-ejecutivo[data-fondo="azul"]:not(.alto-contraste)'), 'fondo ejecutivo en claro');
assert.ok(publica.includes('data-acc="material"') && publica.includes('data-acc="gastoEmpleado"'), 'material y gastos siguen');
console.log('prueba-tema-gris: OK');
