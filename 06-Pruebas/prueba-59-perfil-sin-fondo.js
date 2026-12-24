'use strict';
/* 3.11.59UI: en Ajustes y Perfil ninguna fila se pinta con fondo
   claro al pasar el mouse, tocar o seleccionar. */
const fs=require('fs');const path=require('path');const assert=require('assert');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const sw=leer('02-Frontend/03-Compartido/service-worker.js');
const i=publica.indexOf('id="vigia-59-perfil-sin-fondo"');
assert.ok(i>-1,'capa sin fondo en Perfil');
assert.ok(i>publica.indexOf('id="vigia-579-temas"'),'capa final despues de temas');
const bloque=publica.slice(i,publica.indexOf('</style>',i));
for(const sel of ['.ajustes-nav-btn:hover','.ajustes-nav-btn:active',
  '.ajustes-nav-btn:focus','.usuario-sub-btn:hover','.usuario-sub-btn:active',
  '.ajustes-item.abierto>.ajustes-nav-btn'])
  assert.ok(bloque.includes(sel),'sin fondo en '+sel);
assert.ok(bloque.includes('background-color:transparent!important'),'fondo transparente');
assert.ok(!bloque.includes('--menu-hover')&&!bloque.includes('--menu-activo'),'sin color de hover ni activo');
assert.ok(!bloque.includes('#3a3a41'),'sin gris claro de toque');
assert.ok(bloque.includes('-webkit-tap-highlight-color:transparent'),'sin destello al tocar');
assert.strictEqual((publica.match(/class="dock-control"/g)||[]).length,2,'Dock sigue con dos');
assert.ok(sw.includes('v108'),'cache nueva v108');
assert.ok(publica.includes('3.11.59UI'),'version 59');
console.log('prueba-59-perfil-sin-fondo: OK');
