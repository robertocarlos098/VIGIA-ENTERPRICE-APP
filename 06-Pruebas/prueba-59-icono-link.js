'use strict';
/* 4.12.62UI: al compartir el link aparece el icono de VIGIA. */
const fs=require('fs');const path=require('path');const assert=require('assert');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const cliente=leer('02-Frontend/04-Cliente/index.html');
const servidor=leer('01-Backend/server.js');
const sw=leer('02-Frontend/03-Compartido/service-worker.js');
const img=path.join(raiz,'02-Frontend/03-Compartido/og-vigia.png');
assert.ok(fs.existsSync(img)&&fs.statSync(img).size>20000,'imagen de vista previa existe');
for(const [nombre,html] of [['publica',publica],['cliente',cliente]]){
  const head=html.slice(0,html.indexOf('</head>'));
  assert.ok(head.includes('property="og:image"'),'og:image en '+nombre);
  assert.ok(head.includes('https://vigia-sio1.onrender.com/03-Compartido/og-vigia.png'),'og:image absoluta en '+nombre);
  assert.ok(head.includes('property="og:title"')&&head.includes('name="twitter:card"'),'titulo y tarjeta en '+nombre);
  assert.ok(head.includes('rel="icon"'),'favicon en '+nombre);
}
assert.ok(servidor.includes("ruta === '/03-Compartido/og-vigia.png'"),'servidor sirve la imagen');
assert.ok(publica.includes('vigia-59-perfil-sin-fondo'),'sin fondo en Perfil sigue');
assert.strictEqual((publica.match(/class="dock-control"/g)||[]).length,2,'Dock sigue con dos');
assert.ok(sw.includes('v119'),'cache nueva v119');
assert.ok(publica.includes('4.12.62UI'),'version 59');
console.log('prueba-59-icono-link: OK');
