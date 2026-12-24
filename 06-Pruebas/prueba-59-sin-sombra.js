'use strict';
/* 3.11.59UI: ninguna funcion se pinta con sombra al presionar. */
const fs=require('fs');const path=require('path');const assert=require('assert');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const sw=leer('02-Frontend/03-Compartido/service-worker.js');
const i=publica.indexOf('id="vigia-59-perfil-sin-fondo"');
assert.ok(i>0,'bloque sin sombra existe');
const bloque=publica.slice(i,publica.indexOf('</style>',i));
for(const sel of [
 'body.dark:not(.alto-contraste) #m-ajustes .ajustes-nav-btn:active',
 'body:not(.dark):not(.alto-contraste) #m-ajustes .ajustes-nav-btn:active',
 'body.dark:not(.alto-contraste) #m-ajustes .ajustes-nav-btn:hover',
 'body.dark:not(.alto-contraste) #m-ajustes .usuario-sub-btn:active',
 'body.dark:not(.alto-contraste) #m-acc .acc:active',
 'body:not(.dark):not(.alto-contraste) .menu-lista button:active']){
  assert.ok(bloque.includes(sel),'selector fuerte: '+sel);
}
assert.ok(bloque.includes('background-color:transparent!important'),'fondo transparente');
assert.ok(bloque.includes('box-shadow:none!important'),'sin sombra');
assert.ok(bloque.includes('outline:none!important'),'sin borde blanco');
/* El bloque va despues de la regla que pintaba --menu-activo. */
assert.ok(i>publica.indexOf('background-color:var(--menu-activo)'),'bloque despues de la regla que pintaba');
assert.ok(publica.includes('og-vigia.png'),'icono del link sigue');
assert.strictEqual((publica.match(/class="dock-control"/g)||[]).length,2,'Dock sigue con dos');
assert.ok(sw.includes('v111'),'cache nueva v110');
assert.ok(bloque.includes('#m-ajustes .ajustes-nav-valor{display:none!important}'),'valor interno cubierto');
assert.ok(!publica.includes('Sistema (SF Pro / Segoe UI)'),'opcion corta Sistema');
console.log('prueba-59-sin-sombra: OK');
