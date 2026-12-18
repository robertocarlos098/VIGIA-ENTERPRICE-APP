(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.VIGIA_BIM_PARSER) return;

  var MAX_ARCHIVO=30*1024*1024;
  var ESTADOS=['Pendiente','En proceso','Construido'];

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function obraActual(){
    var id=V.obraSesion();
    return id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
  }
  function porcentaje(parte, total){ return total ? Math.round(parte/total*100) : 0; }

  var ancla=document.getElementById('ses-cron');
  var bloque=document.createElement('div');
  bloque.className='sec';
  bloque.id='ses-bim';
  bloque.innerHTML=
    '<div class="sh"><h4>Modelo BIM y avance</h4><span class="cr-muted" id="bim-resumen"></span></div>'+
    '<div class="ax-cierre">'+
      '<input class="inp" type="file" id="bim-archivo" accept=".ifc" aria-label="Archivo IFC del modelo">'+
      '<button type="button" class="btn sm" id="bim-cargar">Cargar modelo IFC</button>'+
      '<button type="button" class="btn sm" id="bim-quitar">Quitar modelo</button>'+
    '</div>'+
    '<p class="err-form" id="bim-error" role="alert"></p>'+
    '<div id="bim-avance"></div>'+
    '<div class="ax-cierre"><label class="bit-campo">Ver planta<select class="sel" id="bim-planta"></select></label></div>'+
    '<div id="bim-lista" class="ax-lista"></div>';
  if(ancla) ancla.parentNode.insertBefore(bloque, ancla);

  var MOSTRAR_MAX=300;

  function pintar(){
    var o=obraActual();
    var resumen=document.getElementById('bim-resumen');
    var avance=document.getElementById('bim-avance');
    var lista=document.getElementById('bim-lista');
    var selPlanta=document.getElementById('bim-planta');
    if(!resumen) return;
    if(!o || !o.bim){
      resumen.textContent='Sin modelo';
      avance.innerHTML='<p class="empty-s">Cargue el archivo IFC de la obra para ver el avance por planta y por elemento.</p>';
      lista.innerHTML=''; selPlanta.innerHTML='';
      return;
    }
    var todos=o.bim.elementos;
    var construidos=todos.filter(function(x){ return x.estado==='Construido'; }).length;
    resumen.textContent=porcentaje(construidos, todos.length)+'% construido ('+construidos+' de '+todos.length+')';

    var plantas=o.bim.plantas.length ? o.bim.plantas : ['Sin planta'];
    var anterior=selPlanta.value;
    selPlanta.innerHTML='<option value="">Todas las plantas</option>'+plantas.map(function(p){ return '<option>'+esc(p)+'</option>'; }).join('');
    selPlanta.value=plantas.indexOf(anterior)!==-1 || anterior==='' ? anterior : '';

    avance.innerHTML=plantas.map(function(p){
      var grupo=todos.filter(function(x){ return x.planta===p; });
      var hechos=grupo.filter(function(x){ return x.estado==='Construido'; }).length;
      var pct=porcentaje(hechos, grupo.length);
      return '<div class="ax-fila"><div><b>'+esc(p)+'</b>: '+pct+'% ('+hechos+' de '+grupo.length+' construidos)</div>'+
        '<div class="ax-barra"><span style="width:'+pct+'%;background:#15803d"></span></div></div>';
    }).join('');

    var visibles=todos.filter(function(x){ return !selPlanta.value || x.planta===selPlanta.value; });
    var mostrados=visibles.slice(0, MOSTRAR_MAX);
    lista.innerHTML=mostrados.length ? mostrados.map(function(x){
      return '<div class="ax-fila"><div><b>'+esc(x.nombre)+'</b> - '+esc(x.clase.replace('IFC',''))+' - '+esc(x.planta)+'</div>'+
        '<div class="ax-cierre"><select class="sel" data-bim-estado="'+esc(x.guid)+'">'+
        ESTADOS.map(function(s){ return '<option'+(s===x.estado?' selected':'')+'>'+s+'</option>'; }).join('')+
        '</select></div></div>';
    }).join('')+(visibles.length>MOSTRAR_MAX ? '<p class="cr-muted">Mostrando '+MOSTRAR_MAX+' de '+visibles.length+'. Elija una planta para ver el resto.</p>' : '')
      : '<p class="empty-s">Sin elementos en esta planta.</p>';
  }

  document.getElementById('bim-cargar').addEventListener('click', function(){
    var error=document.getElementById('bim-error');
    var o=obraActual();
    var archivo=document.getElementById('bim-archivo').files[0];
    if(!o){ error.textContent='Abra primero una obra.'; return; }
    if(!archivo){ error.textContent='Seleccione el archivo IFC.'; return; }
    if(archivo.size>MAX_ARCHIVO){ error.textContent='El archivo supera 30 MB. Divídalo por partes.'; return; }
    var lector=new FileReader();
    lector.onload=function(){
      var r=window.VIGIA_BIM_PARSER.leer(lector.result);
      if(r.error){ error.textContent=r.error; return; }
      var previos={};
      if(o.bim) o.bim.elementos.forEach(function(x){ previos[x.guid]=x.estado; });
      o.bim={
        archivo:archivo.name,
        cargado:new Date().toISOString(),
        plantas:r.plantas,
        elementos:r.elementos.map(function(x){
          return {guid:x.guid, clase:x.clase, nombre:x.nombre, planta:x.planta, estado:previos[x.guid]||'Pendiente'};
        })
      };
      error.textContent='';
      document.getElementById('bim-archivo').value='';
      V.guardarEntradas();
      pintar();
    };
    lector.onerror=function(){ error.textContent='No se pudo leer el archivo.'; };
    lector.readAsText(archivo);
  });

  document.getElementById('bim-quitar').addEventListener('click', function(){
    var o=obraActual();
    if(!o || !o.bim) return;
    V.confirmar({
      titulo:'Quitar modelo',
      texto:'Se quitará el modelo cargado y el avance registrado por elemento. El archivo IFC original no se borra.',
      etiqueta:'Quitar',
      onAceptar:function(){ delete o.bim; V.guardarEntradas(); pintar(); }
    });
  });

  document.getElementById('bim-lista').addEventListener('change', function(e){
    var sel=e.target.closest('[data-bim-estado]');
    if(!sel) return;
    var o=obraActual();
    if(!o || !o.bim) return;
    var elemento=o.bim.elementos.find(function(x){ return x.guid===sel.dataset.bimEstado; });
    if(!elemento) return;
    elemento.estado=sel.value;
    elemento.fecha=new Date().toISOString();
    V.guardarEntradas();
    pintar();
  });

  document.getElementById('bim-planta').addEventListener('change', pintar);

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
