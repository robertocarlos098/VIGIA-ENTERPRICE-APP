(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.VIGIA_BITACORA) return;

  var TIPOS=['Seguridad','Calidad','Retraso','Ambiental','Proveedor'];
  var SEVERIDADES={'Leve':'Aprobado','Grave':'Pendiente','Crítica':'Crítica'};
  var MAX_FOTO=1024*1024;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function obraActual(){
    var id=V.obraSesion();
    return id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
  }
  function fecha(iso){
    return window.VIGIA_PREFS ? VIGIA_PREFS.fechaCorta(iso) : String(iso||'').slice(0,10);
  }
  function identificador(p){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
  function diasDesde(iso){
    var d=new Date(iso);
    if(isNaN(d.getTime())) return 0;
    return Math.floor((Date.now()-d.getTime())/86400000);
  }

  /* ---------- seccion dentro de la sesion de la obra ---------- */
  var ancla=document.getElementById('ses-historial') || document.getElementById('ses-cron');
  var bloque=document.createElement('div');
  bloque.className='sec';
  bloque.id='ses-incidencias';
  bloque.innerHTML=
    '<div class="sh"><h4>Incidencias</h4><span class="cr-muted" id="inc-resumen"></span></div>'+
    '<form id="inc-form" class="ax-form">'+
      '<label>Tipo<select class="sel" name="tipo">'+TIPOS.map(function(t){ return '<option>'+t+'</option>'; }).join('')+'</select></label>'+
      '<label>Severidad<select class="sel" name="severidad"><option>Leve</option><option>Grave</option><option>Crítica</option></select></label>'+
      '<label class="full">Descripción<textarea class="inp" name="descripcion" rows="2" maxlength="600" required></textarea></label>'+
      '<label>Ubicación exacta<input class="inp" name="ubicacion" maxlength="120" placeholder="Eje, nivel, frente"></label>'+
      '<label>Elemento del modelo BIM<select class="sel" name="elemento"><option value="">Sin ubicar en el modelo</option></select></label>'+
      '<label>Personas afectadas<input class="inp" type="number" name="personas" min="0" max="999" value="0"></label>'+
      '<label>Hubo lesiones<select class="sel" name="lesiones"><option value="no">No</option><option value="si">Sí</option></select></label>'+
      '<label>Responsable de la corrección<input class="inp" name="responsable" maxlength="120" required></label>'+
      '<label>Plazo de corrección<input class="inp" type="date" name="plazo" required></label>'+
      '<label class="full">Foto de respaldo (obligatoria, hasta 1 MB)<input class="inp" type="file" name="foto" accept="image/*" required></label>'+
      '<p class="err-form" id="inc-error" role="alert"></p>'+
      '<div class="fbtns full"><button type="submit" class="btn blue">Registrar incidencia</button></div>'+
    '</form>'+
    '<div id="inc-lista" class="ax-lista"></div>';
  if(ancla) ancla.parentNode.insertBefore(bloque, ancla);

  function opcionesModelo(o){
    var sel=document.querySelector('#inc-form [name="elemento"]');
    if(!sel) return;
    var actual=sel.value;
    var elementos=(o && o.bim) ? o.bim.elementos : [];
    sel.innerHTML='<option value="">Sin ubicar en el modelo</option>'+elementos.map(function(x){
      return '<option value="'+esc(x.guid)+'">'+esc(x.nombre)+' ('+esc(x.planta)+')</option>';
    }).join('');
    sel.value=elementos.some(function(x){ return x.guid===actual; }) ? actual : '';
  }

  function pintar(){
    var o=obraActual();
    opcionesModelo(o);
    var cont=document.getElementById('inc-lista');
    if(!cont) return;
    if(!o){ cont.innerHTML=''; return; }
    var lista=(o.incidencias||[]).slice().reverse();
    var abiertas=lista.filter(function(x){ return x.estado!=='Cerrada'; }).length;
    document.getElementById('inc-resumen').textContent=abiertas+' abiertas de '+lista.length;
    cont.innerHTML=lista.length ? lista.map(function(x){
      var cerrar=x.estado==='Cerrada' ? '' :
        '<div class="ax-cierre"><input class="inp" data-inc-nota="'+esc(x.id)+'" maxlength="300" placeholder="Nota de cierre"> '+
        '<button type="button" class="btn sm" data-inc-cerrar="'+esc(x.id)+'">Cerrar incidencia</button></div>';
      var foto=x.foto ? '<a href="'+esc(x.foto.datos)+'" download="'+esc(x.foto.nombre)+'">Ver foto</a>' : '';
      var cierre=x.cierre ? '<div class="cr-muted">Cerrada el '+fecha(x.cierre.fecha)+' por '+esc(x.cierre.firmadoPor)+': '+esc(x.cierre.nota)+'</div>' : '';
      var pill=(x.severidad==='Crítica'?'#b91c1c':(x.severidad==='Grave'?'#b45309':'#15803d'));
      return '<div class="ax-fila">'+
        '<div><span class="pill" style="background:'+pill+'">'+esc(x.severidad)+'</span> <b>'+esc(x.tipo)+'</b> - '+fecha(x.fecha)+
        (x.estado!=='Cerrada' ? ' - '+diasDesde(x.fecha)+' día(s) abierta' : '')+'</div>'+
        '<div>'+esc(x.descripcion)+'</div>'+
        '<div class="cr-muted">Lugar: '+esc(x.ubicacion||'-')+(x.elementoNombre?' | Elemento: '+esc(x.elementoNombre):'')+' | Personas: '+esc(x.personas)+' | Lesiones: '+(x.lesiones?'Sí':'No')+
        ' | Responsable: '+esc(x.responsable)+' | Plazo: '+fecha(x.plazo)+' | '+foto+'</div>'+
        cierre+cerrar+
      '</div>';
    }).join('') : '<p class="empty-s">Sin incidencias registradas en esta obra.</p>';
  }

  function elementoNombre(o, guid){
    if(!guid || !o.bim) return '';
    var e=o.bim.elementos.find(function(x){ return x.guid===guid; });
    return e ? e.nombre+' ('+e.planta+')' : '';
  }

  function registrarBitacora(o, x, clase, texto, estado, refiere){
    var entrada={
      id:identificador('b'),
      fecha:new Date().toISOString(),
      tipo:'NO CONFORMIDAD',
      clase:clase,
      act:texto,
      resp:V.responsable(),
      obra:o.id,
      estado:estado,
      refiere:refiere||null,
      adjunto:null
    };
    V.entradas().push(window.VIGIA_BITACORA.firmar(entrada));
    return entrada.id;
  }

  document.getElementById('inc-form').addEventListener('submit', function(e){
    e.preventDefault();
    var o=obraActual();
    var f=e.target;
    var err=document.getElementById('inc-error');
    if(!o){ err.textContent='Abra primero una obra.'; return; }
    var descripcion=f.elements.descripcion.value.trim();
    if(descripcion.length<10){ err.textContent='Describa la incidencia con al menos 10 caracteres.'; return; }
    var responsable=f.elements.responsable.value.trim();
    if(!responsable){ err.textContent='Indique quién corrige la incidencia.'; return; }
    if(!f.elements.plazo.value){ err.textContent='Indique el plazo de corrección.'; return; }
    var archivo=f.elements.foto.files[0];
    if(!archivo){ err.textContent='La foto de respaldo es obligatoria.'; return; }
    if(archivo.size>MAX_FOTO){ err.textContent='La foto supera 1 MB. Reduzca su tamaño.'; return; }
    err.textContent='';
    var lector=new FileReader();
    lector.onload=function(){
      var severidad=f.elements.severidad.value;
      var tipo=f.elements.tipo.value;
      var registro={
        id:identificador('i'),
        fecha:new Date().toISOString(),
        tipo:tipo,
        severidad:severidad,
        descripcion:descripcion,
        ubicacion:f.elements.ubicacion.value.trim(),
        elemento:f.elements.elemento.value || null,
        elementoNombre:elementoNombre(o, f.elements.elemento.value),
        personas:Math.max(0, Number(f.elements.personas.value)||0),
        lesiones:f.elements.lesiones.value==='si',
        responsable:responsable,
        plazo:f.elements.plazo.value,
        foto:{nombre:archivo.name, tipo:archivo.type, datos:lector.result},
        estado:'Abierta',
        cierre:null,
        entradaId:null
      };
      registro.entradaId=registrarBitacora(o, registro, 'Incidencia',
        'Incidencia '+tipo+' ('+severidad+')'+(registro.elementoNombre?' en '+registro.elementoNombre:'')+': '+descripcion, SEVERIDADES[severidad]);
      o.incidencias=(o.incidencias||[]).concat([registro]);
      V.guardarEntradas();
      f.reset();
      f.elements.personas.value='0';
      pintar();
    };
    lector.onerror=function(){ err.textContent='No se pudo leer la foto.'; };
    lector.readAsDataURL(archivo);
  });

  document.getElementById('inc-lista').addEventListener('click', function(e){
    var b=e.target.closest('[data-inc-cerrar]');
    if(!b) return;
    var o=obraActual();
    if(!o) return;
    var x=(o.incidencias||[]).find(function(r){ return r.id===b.dataset.incCerrar; });
    if(!x || x.estado==='Cerrada') return;
    var nota=document.querySelector('[data-inc-nota="'+x.id+'"]').value.trim();
    if(nota.length<5){ V.mostrarEstado('Escriba una nota de cierre de al menos 5 caracteres.'); return; }
    x.estado='Cerrada';
    x.cierre={fecha:new Date().toISOString(), nota:nota, firmadoPor:V.responsable()};
    registrarBitacora(o, x, 'Resolución', 'Cierre de incidencia: '+nota, 'Aprobado', x.entradaId);
    V.guardarEntradas();
    pintar();
  });

  window.VIGIA_INCIDENCIAS={ abiertas:function(o){ return (o.incidencias||[]).filter(function(x){ return x.estado!=='Cerrada'; }); } };
  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
