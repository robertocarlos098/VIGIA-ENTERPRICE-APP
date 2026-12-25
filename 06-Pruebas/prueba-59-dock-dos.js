'use strict';
/* 4.12.62UI: en Dock y tamano quedan solo Tamano y Aplicacion,
   uno al lado del otro. Ampliacion fuera, tambien si una version
   vieja mezclada la trae. */
const fs=require('fs');const path=require('path');const assert=require('assert');const vm=require('vm');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const privada=leer('02-Frontend/02-Privada/index.html');
const cliente=leer('02-Frontend/04-Cliente/index.html');
const servidor=leer('01-Backend/server.js');
const sw=leer('02-Frontend/03-Compartido/service-worker.js');
assert.strictEqual((publica.match(/class="dock-control"/g)||[]).length,2,'solo dos controles');
assert.ok(!publica.includes('id="dock-ampliacion"'),'fuera deslizador Ampliacion');
assert.ok(!publica.includes('data-dock-valor="dock-ampliacion'),'fuera botones Ampliacion');
const sec=publica.slice(publica.indexOf('id="vigia-dock-tamano"'));
const orden=sec.slice(0,sec.indexOf('</section>'));
assert.ok(orden.indexOf('<b>Tamaño</b>')>-1&&orden.indexOf('<b>Tamaño</b>')<orden.indexOf('<b>Aplicación</b>'),'Tamano y luego Aplicacion');
assert.ok(!orden.includes('<b>Ampliación</b>'),'sin titulo Ampliacion');
/* Ejecutar la limpieza: si viene Ampliacion mezclada, se quita */
const m=publica.match(/<script id="vigia-573-dock-sin-repetido">([\s\S]*?)<\/script>/);
assert.ok(m,'script de limpieza presente');
function control(nombre){return {quitado:false,
  querySelector:()=>({textContent:nombre}),
  remove(){this.quitado=true;}};}
const controles=[control('Tamaño'),control('Ampliación'),control('Aplicación')];
const document={getElementById:id=>(id==='vigia-dock-tamano'?{querySelectorAll:()=>controles}:null),
  addEventListener(){}};
const contexto={document,console};vm.createContext(contexto);
vm.runInContext(m[1],contexto);
assert.ok(!controles[0].quitado&&controles[1].quitado&&!controles[2].quitado,'solo se quita Ampliacion');
assert.ok(publica.includes('vigia-579-temas'),'temas siguen');
assert.ok(sw.includes('v119'),'cache nueva v119');
assert.ok(publica.includes('4.12.62UI')&&privada.includes('3.11.59UI')&&cliente.includes('4.12.62UI')&&servidor.includes('4.12.62UI'),'version 59 en todo');
assert.ok(!publica.includes('3.11.579UI'),'sin version vieja');
console.log('prueba-59-dock-dos: OK');
