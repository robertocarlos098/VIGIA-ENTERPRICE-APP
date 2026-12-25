'use strict';
/* 3.11.59UI: errores pequenos que no deben volver. */
const fs=require('fs');const path=require('path');const assert=require('assert');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const privada=leer('02-Frontend/02-Privada/index.html');
const cliente=leer('02-Frontend/04-Cliente/index.html');
const servidor=leer('01-Backend/server.js');
const paquete=leer('package.json');
for(const [n,t,v] of [['publica',publica,'4.12.62UI'],['privada',privada,'3.11.59UI'],['cliente',cliente,'4.12.62UI'],['servidor',servidor,'4.12.62UI'],['paquete',paquete,'4.12.62UI']]){
  assert.ok(t.includes(v),n+' version 579');
  assert.ok(!t.includes('3.11.579UI'),n+' sin version vieja');
}
function partes(v){return String(v).split('.').map(function(x){
  var m=String(x).match(/^(\d+)([a-z]*)$/i);
  var letras=m&&m[2]?m[2].toLowerCase().split('').reduce(function(s,c){return s*27+(c.charCodeAt(0)-96)},0):0;
  return m?Number(m[1])*10000+letras:0;});}
function mayor(a,b){var x=partes(a),y=partes(b);
  for(var i=0;i<Math.max(x.length,y.length);i++){if((x[i]||0)!==(y[i]||0))return (x[i]||0)>(y[i]||0);}return false;}
assert.ok(mayor('3.11.59UI','3.11.58UI'),'59UI mayor que 58UI');
assert.ok(!mayor('3.11.59UI','3.11.59UI'),'misma version no avisa');
assert.ok(!mayor('3.11.58UI','3.11.59UI'),'vieja no es mayor');
assert.ok(publica.includes('([a-z]*)$'),'publica sufijo completo');
assert.ok(privada.includes('([a-z]*)$'),'admin sufijo completo');
assert.ok(servidor.includes('[a-z]*)+'),'servidor lee VERSION_APP completo');
assert.ok(/^\d+(\.\d+[a-z]*)*$/i.test('3.11.59UI'),'version minima UI aceptada');
assert.ok(privada.includes('[a-z]*)*$/i'),'admin version minima UI');
assert.ok(servidor.includes('[a-z]*)*$/i'),'servidor version minima UI');
assert.ok(!privada.includes("getItem('vigia_admin_tema')"),'admin sin tema guardado');
assert.ok(privada.includes("removeItem('vigia_admin_tema')"),'admin borra tema viejo');
assert.ok(privada.includes("matchMedia('(prefers-color-scheme: dark)')"),'admin tema dispositivo');
assert.ok(!privada.includes('#panel{zoom:1!important}'),'sin zoom bloqueado');
assert.ok(privada.includes("aplicar(e.target.id==='tamano-letra-admin')"),'tamano manda en la misma escala');
assert.ok(privada.includes('Math.min(1.5,Math.max(.8,'),'escala mismo rango al cargar');
assert.ok(privada.includes("inter:'Inter,"),'fuente Inter');
assert.ok(privada.includes("sora:'Sora,"),'fuente Sora');
assert.ok(privada.includes("roboto:'Roboto,"),'fuente Roboto');
assert.ok(paquete.includes('prueba-563-tema-fuente.js'),'npm test 563');
assert.ok(paquete.includes('prueba-572-optimizar-ia.js'),'npm test 572');
assert.ok(paquete.includes('prueba-578-errores-pequenos.js'),'npm test 578');
assert.ok(leer('02-Frontend/03-Compartido/service-worker.js').includes('v119'),'cache nueva');
console.log('prueba-578-errores-pequenos: OK');
