'use strict';
/* 4.12.62UI: lista completa sin tocar el admin.
   Iconos vivos, Actas y Plantillas con senal, link en Bitacora,
   GPS firme, fotos legibles, instructor y sin salto al bajar. */
const fs=require('fs');const path=require('path');const assert=require('assert');const crypto=require('crypto');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const privada=leer('02-Frontend/02-Privada/index.html');
const cliente=leer('02-Frontend/04-Cliente/index.html');
const servidor=leer('01-Backend/server.js');
const sw=leer('02-Frontend/03-Compartido/service-worker.js');
const paquete=leer('package.json');
assert.ok(publica.includes('4.12.62UI'),'publica 4.12.62UI');
assert.ok(cliente.includes('4.12.62UI'),'cliente 4.12.62UI');
assert.ok(servidor.includes('4.12.62UI'),'servidor 4.12.62UI');
assert.ok(paquete.includes('"version": "4.12.62UI"'),'paquete 4.12.62UI');
assert.ok(sw.includes('vigia-red-primero-4.12.62UI-v119'),'cache nueva v119');
/* Admin intacto: ni un byte cambiado en esta entrega. */
assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(raiz,'02-Frontend/02-Privada/index.html'))).digest('hex'),
 'e45a25def1120cae4064cc7e6471d31a59e391fc2bd415dcde37c05057d211d0','admin sin cambios');
assert.ok(privada.includes('3.11.59UI'),'admin conserva su version');
/* Parche de la lista, una sola vez. */
assert.strictEqual((publica.match(/id="vigia-60-lista"/g)||[]).length,1,'un solo bloque de estilo 60');
assert.strictEqual((publica.match(/id="vigia-60-lista-js"/g)||[]).length,1,'un solo bloque js 60');
assert.ok(publica.includes('overscroll-behavior-y:none!important'),'sin salto al bajar para actualizar');
assert.ok(publica.includes('saturate(1.65)'),'iconos con color vivo');
assert.ok(publica.includes('senal-desplegar'),'senal de desplegar');
assert.ok(publica.includes('Toca para desplegar'),'texto de desplegar');
assert.ok(publica.includes('#f-entrada select[name="tipo"]'),'Actas con senal');
assert.ok(publica.includes("getElementById('bit-plantilla')"),'Plantillas con senal');
assert.ok(publica.includes('vigia-bit-link'),'link en bitacora');
assert.ok(publica.includes('Link de mi cliente'),'titulo link cliente');
assert.ok(publica.includes("fetch(base60()+'/api/enlaces'"),'crear link directo');
assert.ok(publica.includes('vbl-whatsapp')&&publica.includes('vbl-copiar'),'enviar link');
assert.ok(publica.includes("closest('[data-act=\"geo\"]')"),'GPS boton reforzado');
assert.ok(publica.includes('vigia60Buscando'),'GPS sin quedarse buscando');
assert.ok(publica.includes('vigia-subir-fotos'),'foto subir legible');
assert.ok(publica.includes("getElementById('mf-file')"),'foto input conocido');
assert.ok(publica.includes('Soy tu instructor'),'instructor primera vez');
assert.ok(publica.includes('Link para tu cliente'),'instructor ensena el link');
assert.ok(publica.includes('guiaAutoProgramada'),'guia sale sola una vez');
/* Cadena de comunicacion: toda ruta que piden publica y admin
   existe en el servidor, y el servidor habla con Supabase. */
function rutas(texto){return [...new Set(texto.match(/\/api\/[a-z0-9/_-]+/g)||[])];}
for(const ruta of rutas(publica)) assert.ok(servidor.includes(ruta),'ruta publica en servidor: '+ruta);
for(const ruta of rutas(privada)) assert.ok(servidor.includes(ruta),'ruta admin en servidor: '+ruta);
for(const marca of ['SUPABASE_URL','SUPABASE_SERVICE','vigia_estados','vigia_enlaces'])
  assert.ok(servidor.includes(marca),'servidor Supabase: '+marca);
console.log('prueba-60-lista: OK');
