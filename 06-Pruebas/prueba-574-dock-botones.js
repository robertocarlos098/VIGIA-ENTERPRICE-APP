'use strict';
const fs=require('fs');const path=require('path');const assert=require('assert');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const privada=leer('02-Frontend/02-Privada/index.html');
assert.ok(!publica.includes('String(app/100)'),'sin variable app rota');
assert.strictEqual((publica.match(/class="dock-control"/g)||[]).length,2,'solo dos controles');
for(const v of ['dock-tamano:80','dock-tamano:120','dock-ampliacion:0','dock-ampliacion:25','dock-ampliacion:60'])
  assert.ok(publica.includes('data-dock-valor="'+v+'"'),'boton '+v);
assert.ok(publica.includes("dispatchEvent(new Event('input'"),'boton mueve y guarda');
assert.ok(publica.includes('iaEnCurso'),'ia viva sin repetir');
assert.ok(publica.includes('3.11.577UI')&&privada.includes('3.11.577UI'),'version 574');
console.log('prueba-574-dock-botones: OK');
