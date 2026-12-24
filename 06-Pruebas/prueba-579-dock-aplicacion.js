'use strict';
/* Prueba real: ejecuta los scripts del Dock tal como estan en el
   HTML, mueve el deslizador Aplicacion, toca su boton Pequeno y
   comprueba zoom aplicado y guardado. Nada de texto suelto. */
const fs=require('fs');const path=require('path');const assert=require('assert');const vm=require('vm');
const raiz=path.join(__dirname,'..');const leer=r=>fs.readFileSync(path.join(raiz,r),'utf8');
const publica=leer('02-Frontend/01-Publica/index.html');
const privada=leer('02-Frontend/02-Privada/index.html');
const cliente=leer('02-Frontend/04-Cliente/index.html');
const servidor=leer('01-Backend/server.js');
function script(id){
  const m=publica.match(new RegExp('<script id="'+id+'">([\\s\\S]*?)</script>'));
  assert.ok(m,'script '+id+' presente');return m[1];
}
const guardado={};
const localStorage={getItem:k=>(k in guardado?guardado[k]:null),
  setItem:(k,v)=>{guardado[k]=String(v);},removeItem:k=>{delete guardado[k];}};
function entrada(id,min,max,valor){return {id,min:String(min),max:String(max),value:String(valor),
  style:{setProperty(){}},
  dispatchEvent(){ manejadores.input({target:this}); return true; }};}
const entradas={'dock-tamano':entrada('dock-tamano',80,120,100),
  'app-tamano':entrada('app-tamano',80,120,100)};
const cuerpo={style:{}};
const barra={style:{setProperty(){}}};
function control(nombre){return {quitado:false,
  querySelector:()=>({textContent:nombre}),
  remove(){this.quitado=true;}};}
const controles=[control('Tamaño'),control('Ampliación'),control('Aplicación'),control('Aplicación')];
const seccion={querySelectorAll:()=>controles};
const manejadores={};
const document={
  documentElement:{style:{setProperty(){}}},
  activeElement:null,
  querySelector:s=>(s==='.wrap'?cuerpo:null),
  querySelectorAll:s=>(s==='.vigia-ribbon'?[barra]:[]),
  getElementById:id=>entradas[id]||(id==='vigia-dock-tamano'?seccion:null),
  addEventListener:(tipo,fn)=>{manejadores[tipo]=fn;}
};
const contexto={document,localStorage,console,
  setTimeout:()=>0,setInterval:()=>0,
  Event:class{constructor(tipo){this.type=tipo;}}};
vm.createContext(contexto);
vm.runInContext(script('vigia-570-dock-controles'),contexto);
assert.strictEqual(cuerpo.style.zoom,'1','al entrar la app va al 100%');
entradas['app-tamano'].value='115';
manejadores.input({target:entradas['app-tamano']});
assert.strictEqual(cuerpo.style.zoom,'1.15','deslizador Aplicacion hace zoom real');
assert.strictEqual(guardado['vigia-tamano-app'],'115','tamano de aplicacion guardado');
vm.runInContext(script('vigia-574-dock-botones'),contexto);
const boton={getAttribute:()=>'app-tamano:80'};
manejadores.click({target:{closest:()=>boton}});
assert.strictEqual(String(entradas['app-tamano'].value),'80','boton Pequeno mueve el deslizador');
assert.strictEqual(guardado['vigia-tamano-app'],'80','boton Pequeno guarda en su clave');
assert.strictEqual(cuerpo.style.zoom,'0.8','boton Pequeno aplica el zoom');
vm.runInContext(script('vigia-573-dock-sin-repetido'),contexto);
assert.strictEqual(controles[2].quitado,false,'Aplicacion no se borra');
assert.strictEqual(controles[3].quitado,true,'el repetido de verdad si se quita');
assert.strictEqual((publica.match(/class="dock-control"/g)||[]).length,2,'dos controles en el Dock');
for(const v of ['app-tamano:80','app-tamano:100','app-tamano:120'])
  assert.ok(publica.includes('data-dock-valor="'+v+'"'),'boton '+v);
/* Cada usuario con sus obras: servidor, aparato y link del cliente */
assert.ok(servidor.includes('FROM vigia_estados WHERE usuario_id = $1'),'estado por usuario en servidor');
assert.ok(servidor.includes('almacen.getEstado(usuario.id)'),'cada cuenta carga su estado');
assert.ok(servidor.includes('almacen.getEstado(enlace.usuarioId)'),'link carga solo al dueno de la obra');
assert.ok(servidor.includes("return obras.filter((o) => String(o.id) === String(enlace.obraId));"),'link de una obra solo abre esa obra');
assert.ok(publica.includes("claveEstado=KEY+':'+encodeURIComponent(usuarioEstado);"),'copia local por usuario');
assert.ok(publica.includes('state=seed();'),'al cerrar sesion queda vacio');
assert.ok(publica.includes('3.11.59UI')&&privada.includes('3.11.59UI')&&cliente.includes('3.11.59UI')&&servidor.includes('3.11.59UI'),'version 579 en todo');
/* Temas actualizados en las tres areas, misma paleta */
assert.ok(publica.includes('id="vigia-579-temas"'),'tema publica 579');
assert.ok(privada.includes('id="vigia-579-temas-admin"'),'tema admin 579');
assert.ok(cliente.includes('id="vigia-579-temas-cliente"'),'tema cliente 579');
for(const color of ['#f2f2f7','#1c1c1e','#2c2c2e','#38383a'])
  assert.ok(publica.includes(color)&&privada.includes(color)&&cliente.includes(color),'paleta unida '+color);
assert.ok(privada.includes('name="theme-color"'),'admin barra del telefono con tema');
assert.ok(cliente.includes(':root[data-tema="oscuro"] body'),'cliente tema por data-tema');
/* El tema de la publica cambia de verdad y pinta la barra */
function probarTema(oscuro){
  const clases=new Set(); const meta={valor:'',setAttribute(k,v){this.valor=v;}};
  const doc={body:{dataset:{},classList:{toggle:(c,s)=>{s?clases.add(c):clases.delete(c);}}},
    documentElement:{style:{}},
    querySelector:s=>(s.includes('theme-color')?meta:null),
    addEventListener(){}};
  const ctx={document:doc,localStorage:{removeItem(){}},console,setTimeout:()=>0,
    window:{matchMedia:q=>({matches:q.includes('dark')?oscuro:false,addEventListener(){}}),innerWidth:390},
    matchMedia:q=>({matches:q.includes('dark')?oscuro:false,addEventListener(){}})};
  vm.createContext(ctx);
  vm.runInContext(script('vigia-tema-dispositivo-559'),ctx);
  return {clases,meta,esquema:doc.documentElement.style.colorScheme};
}
const enOscuro=probarTema(true);
assert.ok(enOscuro.clases.has('dark'),'dispositivo oscuro pone tema oscuro');
assert.strictEqual(enOscuro.meta.valor,'#000000','barra negra en oscuro');
assert.strictEqual(enOscuro.esquema,'dark','controles del sistema en oscuro');
const enClaro=probarTema(false);
assert.ok(!enClaro.clases.has('dark'),'dispositivo claro pone tema claro');
assert.strictEqual(enClaro.meta.valor,'#f2f2f7','barra clara en claro');
assert.strictEqual(enClaro.esquema,'light','controles del sistema en claro');
console.log('prueba-579-dock-aplicacion: OK');
