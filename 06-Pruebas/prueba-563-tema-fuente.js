'use strict';
/* 3.11.577UI: tema siempre del dispositivo y letra real. */
const fs=require('fs');const path=require('path');const assert=require('assert');
const raiz=path.join(__dirname,'..');
const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const privada=leer('02-Frontend/02-Privada/index.html');
const cliente=leer('02-Frontend/04-Cliente/index.html');
const servidor=leer('01-Backend/server.js');
for(const [n,t] of [['publica',publica],['privada',privada],['cliente',cliente],['servidor',servidor]]){
  assert.ok(t.includes('3.11.577UI'),n+' version 563');
  assert.ok(!t.includes('3.11.562UI'),n+' sin version vieja');
}
assert.ok(!publica.includes('name="tema"'),'publica sin selector de tema');
assert.ok(publica.includes("ajustes.tema='sistema'"),'publica tema sistema');
assert.ok(publica.includes('fonts.googleapis.com/css2?family=Inter'),'fuentes reales cargadas');
assert.ok(publica.includes('id="pf-letra"><option value="sistema">Sistema (SF Pro / Segoe UI)'),'letra sistema por defecto');
assert.ok(publica.includes('--vigia-fuente-app'),'variable de fuente publica');
assert.ok(!privada.includes('id="tema-admin"'),'admin sin boton de tema');
assert.ok(!privada.includes('data-fondo-admin'),'admin sin botones Claro/Negro');
assert.ok(privada.includes('tarjetaActualizacionAdmin'),'admin tarjeta actualizacion');
assert.ok(privada.includes('btn-buscar-actualizacion-admin'),'admin buscar actualizacion');
assert.ok(privada.includes('SF Pro Text'),'admin letra sistema');
assert.ok(!cliente.includes('>Claro</button>'),'cliente sin botones de tema');
assert.ok(cliente.includes('SF Pro Text'),'cliente letra sistema');
assert.ok(leer('02-Frontend/03-Compartido/service-worker.js').includes('v104'),'cache nueva');
console.log('prueba-563-tema-fuente: OK');
