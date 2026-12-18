(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var CLAVE='vigia-prefs';
  var CLAVE_AJUSTES='vigia-ajustes';
  var VERSION_APP='3.0.0';
  var DEFECTO={
    fecha:'dominicano', moneda:'RD$', unidadArea:'m2', unidadLongitud:'m',
    idioma:'es', tamano:'normal', altoContraste:false,
    inicioJornada:'07:00', finJornada:'17:00', avisoBitacora:false,
    informe:{avance:true, incidencias:true, almacen:true, vencimientos:true, encabezado:'VIGIA - Informe diario', logo:''},
    plantillas:[], tiposVencimiento:[],
    respaldoCadaDias:0, ultimoRespaldo:''
  };

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function leer(){
    var p=JSON.parse(JSON.stringify(DEFECTO));
    try{
      var r=localStorage.getItem(CLAVE);
      if(r) p=Object.assign(p, JSON.parse(r));
    }catch(e){ /* sin almacenamiento disponible: se usan los valores por defecto */ }
    return p;
  }
  var P=leer();
  function guardar(){
    try{ localStorage.setItem(CLAVE, JSON.stringify(P)); return true; }
    catch(e){ V.mostrarEstado('No se pudieron guardar las preferencias en este navegador.'); return false; }
  }

  /* ---------- formatos compartidos por los demas modulos ---------- */
  function fechaCorta(iso){
    var d=new Date(iso);
    if(!iso || isNaN(d.getTime())) return '';
    function p(n){ return ('0'+n).slice(-2); }
    if(P.fecha==='iso') return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
    return p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear();
  }
  function fechaHora(iso){
    var d=new Date(iso);
    if(!iso || isNaN(d.getTime())) return '-';
    function p(n){ return ('0'+n).slice(-2); }
    return fechaCorta(iso)+' '+p(d.getHours())+':'+p(d.getMinutes());
  }
  function area(m2){
    if(P.unidadArea==='ha') return (m2/10000).toFixed(2)+' ha';
    if(P.unidadArea==='ft2') return Math.round(m2*10.7639).toLocaleString('es-DO')+' ft2';
    return Math.round(m2).toLocaleString('es-DO')+' m2';
  }
  function longitud(m){
    if(P.unidadLongitud==='ft') return Math.round(m*3.28084).toLocaleString('es-DO')+' ft';
    return Math.round(m).toLocaleString('es-DO')+' m';
  }
  function monto(texto){
    if(!texto) return '';
    return P.moneda==='ninguna' ? String(texto) : P.moneda+' '+texto;
  }
  window.VIGIA_PREFS={
    get:function(){ return P; },
    fechaCorta:fechaCorta,
    fechaHora:fechaHora,
    area:area,
    longitud:longitud,
    monto:monto
  };

  /* ---------- aplicar al instante ---------- */
  function aplicarVisual(){
    document.body.classList.toggle('alto-contraste', !!P.altoContraste);
    var zoom={normal:'1', grande:'1.15', 'muy-grande':'1.3'}[P.tamano] || '1';
    document.body.style.zoom=zoom;
  }
  function sincronizarPlantillas(){
    var sel=document.getElementById('bit-plantilla');
    if(!sel) return;
    var actuales=Array.prototype.slice.call(sel.querySelectorAll('[data-propia]')).map(function(o){ return o.value+'|'+o.textContent; }).join(';');
    var deseadas=P.plantillas.map(function(pl){ return 'p:'+pl.id+'|'+pl.titulo; }).join(';');
    if(actuales===deseadas) return;
    Array.prototype.slice.call(sel.querySelectorAll('[data-propia]')).forEach(function(o){ o.remove(); });
    P.plantillas.forEach(function(pl){
      var o=document.createElement('option');
      o.value='p:'+pl.id;
      o.textContent=pl.titulo;
      o.setAttribute('data-propia','1');
      sel.appendChild(o);
    });
  }
  function sincronizarTipos(){
    var sel=document.getElementById('cr-tipo');
    if(!sel) return;
    var actuales=Array.prototype.slice.call(sel.querySelectorAll('[data-propio]')).map(function(o){ return o.textContent; }).join(';');
    if(actuales===P.tiposVencimiento.join(';')) return;
    Array.prototype.slice.call(sel.querySelectorAll('[data-propio]')).forEach(function(o){ o.remove(); });
    P.tiposVencimiento.forEach(function(t){
      var o=document.createElement('option');
      o.textContent=t;
      o.setAttribute('data-propio','1');
      sel.appendChild(o);
    });
  }
  function avisosDeRespaldo(){
    if(!P.respaldoCadaDias) return;
    var ultimo=P.ultimoRespaldo ? new Date(P.ultimoRespaldo) : null;
    var dias=ultimo ? (Date.now()-ultimo.getTime())/86400000 : Infinity;
    if(dias>=P.respaldoCadaDias && !document.getElementById('av-respaldo-pref')){
      V.avisar('Recomendado: descargue un respaldo completo (Ajustes, Almacenamiento). '+(ultimo?'Último respaldo: '+fechaCorta(P.ultimoRespaldo)+'.':'Aún no hay respaldos.'), false);
      var marca=document.querySelector('#avisos-sistema .av-error:last-child');
      if(marca) marca.id='av-respaldo-pref';
    }
  }
  function avisosDeBitacora(){
    if(!P.avisoBitacora) return;
    var ahora=new Date();
    var fin=P.finJornada.split(':');
    var limite=new Date(ahora.getFullYear(), ahora.getMonth(), ahora.getDate(), Number(fin[0]), Number(fin[1]));
    if(ahora<limite) return;
    var hoy=ahora.toDateString();
    var hayHoy=V.entradas().some(function(e){ return new Date(e.fecha).toDateString()===hoy; });
    if(!hayHoy && !document.getElementById('av-bitacora-pref')){
      V.avisar('Hoy no hay registros en la bitácora. Revise que la jornada quede documentada.', false);
      var marca=document.querySelector('#avisos-sistema .av-error:last-child');
      if(marca) marca.id='av-bitacora-pref';
    }
  }
  function revisarAvisos(){ avisosDeRespaldo(); avisosDeBitacora(); }
  function refrescarVistas(){ if(V.refrescar) V.refrescar(); }

  /* ---------- seccion de Preferencias dentro de Ajustes ---------- */
  var privacidad=null;
  Array.prototype.slice.call(document.querySelectorAll('#f-ajustes section h4')).forEach(function(h){
    if(h.textContent.trim()==='Privacidad') privacidad=h.closest('section');
  });
  var bloque=document.createElement('div');
  bloque.id='prefs-bloque';
  bloque.innerHTML=
    '<section class="set-sec"><h4>Formato y unidades</h4>'+
      '<label class="set-row"><div><b>Idioma</b><small>Español o inglés (EE. UU.)</small></div><select class="sel" id="pf-idioma"><option value="es">Español</option><option value="en">English (US)</option></select></label>'+
      '<label class="set-row"><div><b>Formato de fecha</b></div><select class="sel" id="pf-fecha"><option value="dominicano">DD/MM/AAAA</option><option value="iso">AAAA-MM-DD</option></select></label>'+
      '<label class="set-row"><div><b>Moneda</b><small>Se usa en informes y montos nuevos</small></div><select class="sel" id="pf-moneda"><option value="RD$">RD$</option><option value="US$">US$</option><option value="ninguna">Sin moneda</option></select></label>'+
      '<label class="set-row"><div><b>Unidad de área</b></div><select class="sel" id="pf-area"><option value="m2">Metros cuadrados</option><option value="ha">Hectáreas</option><option value="ft2">Pies cuadrados</option></select></label>'+
      '<label class="set-row"><div><b>Unidad de longitud</b></div><select class="sel" id="pf-longitud"><option value="m">Metros</option><option value="ft">Pies</option></select></label>'+
    '</section>'+
    '<section class="set-sec"><h4>Pantalla</h4>'+
      '<label class="set-row"><div><b>Tamaño del texto</b><small>Útil con sol o en el celular</small></div><select class="sel" id="pf-tamano"><option value="normal">Normal</option><option value="grande">Grande</option><option value="muy-grande">Muy grande</option></select></label>'+
      '<label class="set-row"><div><b>Alto contraste</b><small>Bordes y textos más marcados</small></div><input type="checkbox" id="pf-contraste"></label>'+
    '</section>'+
    '<section class="set-sec"><h4>Jornada y avisos</h4>'+
      '<label class="set-row"><div><b>Inicio de jornada</b></div><input class="inp" type="time" id="pf-inicio"></label>'+
      '<label class="set-row"><div><b>Fin de jornada</b></div><input class="inp" type="time" id="pf-fin"></label>'+
      '<label class="set-row"><div><b>Avisar si no hay registros al terminar</b></div><input type="checkbox" id="pf-aviso-bitacora"></label>'+
      '<label class="set-row"><div><b>Respaldo recomendado cada</b></div><select class="sel" id="pf-respaldo"><option value="0">Nunca</option><option value="7">7 días</option><option value="30">30 días</option></select></label>'+
    '</section>'+
    '<section class="set-sec"><h4>Informe diario en PDF</h4>'+
      '<label class="set-row"><div><b>Mostrar avance de cada obra</b></div><input type="checkbox" id="pf-inf-avance"></label>'+
      '<label class="set-row"><div><b>Mostrar evidencias del día</b></div><input type="checkbox" id="pf-inf-incidencias"></label>'+
      '<label class="set-row"><div><b>Mostrar almacén bajo mínimo</b></div><input type="checkbox" id="pf-inf-almacen"></label>'+
      '<label class="set-row"><div><b>Mostrar vencimientos de 30 días</b></div><input type="checkbox" id="pf-inf-vencimientos"></label>'+
      '<label class="set-row"><div><b>Encabezado</b></div><input class="inp" id="pf-inf-encabezado" maxlength="80"></label>'+
      '<label class="set-row"><div><b>Logo de la empresa</b><small>PNG o JPG, hasta 300 KB</small></div><input type="file" id="pf-inf-logo" accept="image/png,image/jpeg" class="inp"></label>'+
      '<div class="set-btns"><button type="button" class="btn sm" id="pf-inf-logo-quitar">Quitar logo</button><span class="mono-s" id="pf-inf-logo-estado"></span></div>'+
    '</section>'+
    '<section class="set-sec"><h4>Plantillas de bitácora propias</h4>'+
      '<label class="set-row"><div><b>Nombre</b></div><input class="inp" id="pf-pl-titulo" maxlength="60"></label>'+
      '<label class="set-row"><div><b>Tipo</b></div><select class="sel" id="pf-pl-tipo"><option>ACTA</option><option>OBSERVACIÓN</option><option>NO CONFORMIDAD</option></select></label>'+
      '<label class="set-row"><div><b>Texto inicial</b></div><input class="inp" id="pf-pl-texto" maxlength="300"></label>'+
      '<div class="set-btns"><button type="button" class="btn" id="pf-pl-agregar">Agregar plantilla</button></div>'+
      '<div id="pf-pl-lista"></div>'+
    '</section>'+
    '<section class="set-sec"><h4>Tipos de vencimiento propios</h4>'+
      '<label class="set-row"><div><b>Nuevo tipo</b><small>Por ejemplo: Licencia ambiental</small></div><input class="inp" id="pf-tv-nuevo" maxlength="60"></label>'+
      '<div class="set-btns"><button type="button" class="btn" id="pf-tv-agregar">Agregar tipo</button></div>'+
      '<div id="pf-tv-lista"></div>'+
    '</section>'+
    '<section class="set-sec"><h4>Copia de preferencias</h4>'+
      '<div class="set-btns"><button type="button" class="btn" id="pf-exportar">Exportar ajustes</button>'+
      '<label class="btn" style="cursor:pointer">Importar ajustes<input type="file" id="pf-importar" accept=".json,application/json" hidden></label>'+
      '<button type="button" class="btn red" id="pf-reiniciar">Restaurar valores de fábrica</button></div>'+
      '<p class="set-note">Las obras y la bitácora no se modifican con estas opciones.</p>'+
    '</section>'+
    '<section class="set-sec"><h4>Versión</h4>'+
      '<div class="set-info"><span>Versión de VIGIA</span><b>'+VERSION_APP+'</b></div>'+
      '<p class="set-note">3.0.0: inicio de sesión con usuarios y roles. Obras, bitácora firmada, incidencias, cronograma, mapa, informe PDF, modo obra, búsqueda, respaldos, ajustes y motores de medición, PDF, Excel y diagrama de Gantt.</p>'+
    '</section>';
  if(privacidad) privacidad.parentNode.insertBefore(bloque, privacidad);

  function ponerValores(){
    document.getElementById('pf-idioma').value=P.idioma||'es';
    document.getElementById('pf-fecha').value=P.fecha;
    document.getElementById('pf-moneda').value=P.moneda;
    document.getElementById('pf-area').value=P.unidadArea;
    document.getElementById('pf-longitud').value=P.unidadLongitud;
    document.getElementById('pf-tamano').value=P.tamano;
    document.getElementById('pf-contraste').checked=!!P.altoContraste;
    document.getElementById('pf-inicio').value=P.inicioJornada;
    document.getElementById('pf-fin').value=P.finJornada;
    document.getElementById('pf-aviso-bitacora').checked=!!P.avisoBitacora;
    document.getElementById('pf-respaldo').value=String(P.respaldoCadaDias);
    document.getElementById('pf-inf-avance').checked=!!P.informe.avance;
    document.getElementById('pf-inf-incidencias').checked=!!P.informe.incidencias;
    document.getElementById('pf-inf-almacen').checked=!!P.informe.almacen;
    document.getElementById('pf-inf-vencimientos').checked=!!P.informe.vencimientos;
    document.getElementById('pf-inf-encabezado').value=P.informe.encabezado||'';
    document.getElementById('pf-inf-logo-estado').textContent=P.informe.logo?'Logo cargado':'Sin logo';
    pintarListas();
  }
  function pintarListas(){
    document.getElementById('pf-pl-lista').innerHTML=P.plantillas.map(function(pl){
      return '<div class="pf-fila"><span><b>'+esc(pl.titulo)+'</b> ('+esc(pl.tipo)+')</span><button type="button" class="btn sm" data-pf="quitar-pl" data-id="'+esc(pl.id)+'">Quitar</button></div>';
    }).join('');
    document.getElementById('pf-tv-lista').innerHTML=P.tiposVencimiento.map(function(t, i){
      return '<div class="pf-fila"><span>'+esc(t)+'</span><button type="button" class="btn sm" data-pf="quitar-tv" data-indice="'+i+'">Quitar</button></div>';
    }).join('');
  }
  function tomarDeFormulario(){
    P.idioma=document.getElementById('pf-idioma').value||'es';
    P.fecha=document.getElementById('pf-fecha').value;
    P.moneda=document.getElementById('pf-moneda').value;
    P.unidadArea=document.getElementById('pf-area').value;
    P.unidadLongitud=document.getElementById('pf-longitud').value;
    P.tamano=document.getElementById('pf-tamano').value;
    P.altoContraste=document.getElementById('pf-contraste').checked;
    P.inicioJornada=document.getElementById('pf-inicio').value||'07:00';
    P.finJornada=document.getElementById('pf-fin').value||'17:00';
    P.avisoBitacora=document.getElementById('pf-aviso-bitacora').checked;
    P.respaldoCadaDias=Number(document.getElementById('pf-respaldo').value)||0;
    P.informe.avance=document.getElementById('pf-inf-avance').checked;
    P.informe.incidencias=document.getElementById('pf-inf-incidencias').checked;
    P.informe.almacen=document.getElementById('pf-inf-almacen').checked;
    P.informe.vencimientos=document.getElementById('pf-inf-vencimientos').checked;
    P.informe.encabezado=document.getElementById('pf-inf-encabezado').value.trim()||DEFECTO.informe.encabezado;
  }
  function cambiar(){
    tomarDeFormulario();
    if(guardar()){
      aplicarVisual();
      if(window.VIGIA_IDIOMAS) VIGIA_IDIOMAS.fijar(P.idioma);
      sincronizarPlantillas();
      sincronizarTipos();
      refrescarVistas();
      V.mostrarEstado('Preferencias guardadas a las '+new Date().toTimeString().slice(0,5)+'.');
      revisarAvisos();
    }
  }
  bloque.addEventListener('change', function(e){
    if(e.target.id==='pf-inf-logo'){ cargarLogo(e.target); return; }
    if(e.target.id==='pf-importar'){ importar(e.target); return; }
    cambiar();
  });
  function cargarLogo(input){
    var f=input.files && input.files[0];
    if(!f) return;
    if(f.size>300*1024){ V.mostrarEstado('El logo supera los 300 KB.'); input.value=''; return; }
    var lector=new FileReader();
    lector.onload=function(){
      P.informe.logo=lector.result;
      guardar();
      document.getElementById('pf-inf-logo-estado').textContent='Logo cargado';
      V.mostrarEstado('Logo guardado para el informe.');
    };
    lector.readAsDataURL(f);
  }
  document.getElementById('pf-inf-logo-quitar').addEventListener('click', function(){
    P.informe.logo='';
    guardar();
    document.getElementById('pf-inf-logo-estado').textContent='Sin logo';
  });
  document.getElementById('pf-pl-agregar').addEventListener('click', function(){
    var titulo=document.getElementById('pf-pl-titulo').value.trim();
    var texto=document.getElementById('pf-pl-texto').value.trim();
    if(!titulo){ V.mostrarEstado('Escriba un nombre para la plantilla.'); return; }
    if(P.plantillas.length>=20){ V.mostrarEstado('Puede tener hasta 20 plantillas propias.'); return; }
    P.plantillas.push({id:'pl'+Date.now().toString(36), titulo:titulo, tipo:document.getElementById('pf-pl-tipo').value, texto:texto});
    guardar(); pintarListas(); sincronizarPlantillas();
    document.getElementById('pf-pl-titulo').value=''; document.getElementById('pf-pl-texto').value='';
  });
  document.getElementById('pf-tv-agregar').addEventListener('click', function(){
    var t=document.getElementById('pf-tv-nuevo').value.trim();
    if(!t){ V.mostrarEstado('Escriba el nuevo tipo de vencimiento.'); return; }
    if(P.tiposVencimiento.indexOf(t)!==-1){ V.mostrarEstado('Ese tipo ya existe.'); return; }
    P.tiposVencimiento.push(t);
    guardar(); pintarListas(); sincronizarTipos();
    document.getElementById('pf-tv-nuevo').value='';
  });
  bloque.addEventListener('click', function(e){
    var b=e.target.closest('[data-pf]');
    if(!b) return;
    if(b.dataset.pf==='quitar-pl'){
      P.plantillas=P.plantillas.filter(function(x){ return x.id!==b.dataset.id; });
      guardar(); pintarListas(); sincronizarPlantillas();
    }
    if(b.dataset.pf==='quitar-tv'){
      P.tiposVencimiento.splice(Number(b.dataset.indice),1);
      guardar(); pintarListas(); sincronizarTipos();
    }
  });

  /* ---------- copia, importacion y restauracion de preferencias ---------- */
  document.getElementById('pf-exportar').addEventListener('click', function(){
    var paquete={version:'VIGIA ajustes 1', exportado:new Date().toISOString(), preferencias:P, ajustes:null};
    try{ paquete.ajustes=JSON.parse(localStorage.getItem(CLAVE_AJUSTES)||'null'); }catch(e){ paquete.ajustes=null; }
    var blob=new Blob([JSON.stringify(paquete,null,2)],{type:'application/json'});
    var url=URL.createObjectURL(blob);
    var a=document.createElement('a');
    a.href=url; a.download='vigia-ajustes-'+new Date().toISOString().slice(0,10)+'.json';
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); },1000);
    V.mostrarEstado('Ajustes exportados.');
  });
  function importar(input){
    var f=input.files && input.files[0];
    if(!f) return;
    var lector=new FileReader();
    lector.onload=function(){
      var paquete=null;
      try{ paquete=JSON.parse(lector.result); }catch(e){ V.mostrarEstado('El archivo no es válido.'); return; }
      if(!paquete || paquete.version!=='VIGIA ajustes 1' || !paquete.preferencias){ V.mostrarEstado('El archivo no es de ajustes de VIGIA.'); return; }
      V.confirmar({
        titulo:'Importar ajustes',
        texto:'Los ajustes de este navegador se reemplazarán por los del archivo. Las obras no cambian.',
        etiqueta:'Importar',
        onAceptar:function(){
          try{
            localStorage.setItem(CLAVE, JSON.stringify(Object.assign(JSON.parse(JSON.stringify(DEFECTO)), paquete.preferencias)));
            if(paquete.ajustes) localStorage.setItem(CLAVE_AJUSTES, JSON.stringify(paquete.ajustes));
          }catch(e){ V.mostrarEstado('No se pudieron guardar los ajustes.'); return; }
          window.location.reload();
        }
      });
    };
    lector.readAsText(f);
  }
  document.getElementById('pf-reiniciar').addEventListener('click', function(){
    V.confirmar({
      titulo:'Restaurar valores de fábrica',
      texto:'Se borran el formato, las plantillas, el nombre de usuario y los demás ajustes. Las obras y la bitácora se conservan.',
      etiqueta:'Restaurar',
      onAceptar:function(){
        try{ localStorage.removeItem(CLAVE); localStorage.removeItem(CLAVE_AJUSTES); }catch(e){ /* sin almacenamiento */ }
        window.location.reload();
      }
    });
  });

  /* ---------- respaldo recordado y registro de la ultima descarga ---------- */
  document.addEventListener('click', function(e){
    if(e.target.closest('[data-resp="descargar"]')){
      P.ultimoRespaldo=new Date().toISOString();
      guardar();
    }
  });

  var selPlantilla=document.getElementById('bit-plantilla');
  if(selPlantilla){
    selPlantilla.addEventListener('change', function(){
      if(selPlantilla.value.indexOf('p:')!==0) return;
      var id=selPlantilla.value.slice(2);
      var pl=P.plantillas.filter(function(x){ return x.id===id; })[0];
      var form=document.getElementById('f-entrada');
      if(!pl || !form) return;
      form.elements.act.value=pl.texto;
      form.elements.tipo.value=pl.tipo;
    });
  }

  /* ---------- arranque ---------- */
  if(window.VIGIA_IDIOMAS) VIGIA_IDIOMAS.fijar(P.idioma);
  ponerValores();
  aplicarVisual();
  refrescarVistas();
  sincronizarPlantillas();
  sincronizarTipos();
  document.getElementById('f-ajustes').addEventListener('click', function(){ sincronizarTipos(); });
  var observador=new MutationObserver(function(){ sincronizarTipos(); sincronizarPlantillas(); });
  observador.observe(document.body, {childList:true, subtree:true});
  revisarAvisos();
  setInterval(revisarAvisos, 5*60*1000);
  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([revisarAvisos]);
})();
