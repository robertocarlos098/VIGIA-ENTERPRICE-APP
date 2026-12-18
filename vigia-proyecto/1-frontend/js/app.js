/* global L */
(function(){
  var KEY='vigia-obras-v2';
  var COL={'Activo':'#15803d','Pendiente':'#b45309','Crítico':'#b91c1c'};
  var ECOL={'Aprobado':'#15803d','Pendiente':'#b45309','Crítica':'#b91c1c'};
  var TIPOS=['ACTA','OBSERVACIÓN','NO CONFORMIDAD'];
  var ESTADOS_E=['Aprobado','Pendiente','Crítica'];
  var state, editingObra=null, fotosObra=null;

  var ARRS=['fotos','evidencias','equipos','herramientas','almacen','notas'];
  function normalizeState(s){
    if(!s||!Array.isArray(s.obras)) return s;
    if(!s.esquema) s.esquema=2;
    s.obras.forEach(function(o){ ARRS.forEach(function(k){ if(!Array.isArray(o[k])) o[k]=[]; }); });
    if(!Array.isArray(s.entradas)) s.entradas=[];
    if(!Array.isArray(s.lugares)) s.lugares=[];
    return s;
  }
  /* Estado inicial vacio: la aplicacion se entrega sin obras, lugares ni registros de ejemplo. */
  function seed(){ return {esquema:2, obras:[], entradas:[], lugares:[]}; }
  function load(){
    try{ var r=localStorage.getItem(KEY); if(r) return normalizeState(JSON.parse(r)); }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
    return seed();
  }
  function avisar(texto, fijo){
    var cont=document.getElementById('avisos-sistema');
    if(!cont) return;
    var p=document.createElement('div');
    p.className='av-error';
    p.setAttribute('role','alert');
    p.textContent=texto;
    cont.appendChild(p);
    if(!fijo) setTimeout(function(){ if(p.parentNode) p.parentNode.removeChild(p); }, 9000);
  }
  function almacenamientoDisponible(){
    try{
      localStorage.setItem('vigia-prueba','1');
      localStorage.removeItem('vigia-prueba');
      return true;
    }catch(e){ return false; }
  }
  var MENSAJE_SIN_ALMACENAMIENTO='Este navegador no permite guardar datos en esta página. Los cambios se pierden al cerrarla. Abra VIGIA en una ventana normal del navegador o desde el servidor.';
  function save(){
    try{ localStorage.setItem(KEY, JSON.stringify(state)); }
    catch(e){
      if(almacenamientoDisponible()) avisar('No se pudo guardar: el navegador no tiene espacio disponible. Elimina fotos antiguas e inténtalo de nuevo.');
      else avisar(MENSAJE_SIN_ALMACENAMIENTO, true);
    }
  }
  function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  function uid(p){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
  function obraById(id){ return state.obras.find(function(o){return o.id===id;}); }
  function fmtFecha(iso){
    var d=new Date(iso); if(isNaN(d)) return esc(iso);
    function p(n){return String(n).padStart(2,'0');}
    return p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes());
  }

  /* ---------- render ---------- */
  function obrasActivas(){ return state.obras.filter(function(o){ return !o.archivada; }); }
  /* Punto unico de alta de entradas de bitacora. El modulo de bitacora puede firmar cada entrada. */
  function nuevaEntrada(entrada){
    var firmar=window.VIGIA_BITACORA && window.VIGIA_BITACORA.firmar;
    state.entradas.push(firmar ? firmar(entrada) : entrada);
    save();
    renderAll();
  }
  function cerrarMenus(){
    document.querySelectorAll('.menu-lista').forEach(function(m){ m.hidden=true; });
  }
  document.addEventListener('click', function(e){
    if(!e.target.closest('.menu')) cerrarMenus();
  });
  function renderArchivo(){
    var cont=document.getElementById('archivo-panel');
    if(!cont) return;
    var lista=obrasArchivadas();
    if(!lista.length){ cont.hidden=true; cont.innerHTML=''; return; }
    cont.hidden=false;
    cont.innerHTML=
      '<div class="ph"><div><h3>Obras archivadas</h3><p class="muted">'+lista.length+(lista.length===1?' obra archivada':' obras archivadas')+
      '. Puedes recuperarlas o eliminarlas definitivamente.</p></div></div>'+
      '<div class="tw"><table class="arch-tabla"><thead><tr><th>OBRA</th><th>CÓDIGO</th><th>ZONA</th><th>AVANCE</th><th>ACCIONES</th></tr></thead><tbody>'+
      lista.map(function(o){
        return '<tr><td>'+esc(o.name)+'</td><td>'+esc(o.code)+'</td><td>'+esc(o.zone||'')+'</td><td>'+esc(o.avance)+'%</td>'+
          '<td class="arch-acc"><button type="button" class="btn sm" data-act="recuperar-obra" data-id="'+o.id+'">Recuperar</button> '+
          '<button type="button" class="btn sm red" data-act="borrar-obra" data-id="'+o.id+'">Eliminar definitivamente</button></td></tr>';
      }).join('')+
      '</tbody></table></div>';
  }
  function obrasArchivadas(){ return state.obras.filter(function(o){ return o.archivada; }); }

  function renderObras(){
    var activas=obrasActivas();
    document.getElementById('obras-count').textContent=activas.length+(activas.length===1?' obra':' obras');
    var html=activas.map(function(o){
      var c=COL[o.estado]||'#64748b';
      var img=o.fotos.length?'<img class="img" src="'+o.fotos[0].src+'" alt="'+esc(o.name)+'">':'<div class="noimg">Sin foto</div>';
      return '<div class="card" data-card="'+o.id+'">'+
        '<div class="acts"><div class="menu">'+
          '<button type="button" class="menu-btn" data-act="menu-obra" data-id="'+o.id+'" aria-haspopup="true" aria-label="Opciones de la obra">...</button>'+
          '<div class="menu-lista" role="menu" hidden>'+
            '<button type="button" role="menuitem" data-act="edit-obra" data-id="'+o.id+'">Editar</button>'+
            '<button type="button" role="menuitem" data-act="del-obra" data-id="'+o.id+'">Archivar</button>'+
          '</div></div></div>'+
        img+
        '<div class="cap"><div class="u">'+[esc(o.zone), esc(o.coords)].filter(Boolean).join(', ')+'</div></div>'+
        '<div class="tag" style="background:'+c+'1a"><span class="badge" style="background:'+c+'">'+esc(o.code)+'</span><span class="pill" style="background:'+c+'">'+esc(o.estado)+'</span></div>'+
        '<div class="body">'+
          '<div class="name">'+esc(o.name)+'</div>'+
          '<div class="sub">'+esc(o.sub)+'</div>'+
          '<div class="row"><span>Avance</span><b>'+esc(o.avance)+'%</b></div>'+
          '<div class="bar"><i style="width:'+Math.max(0,Math.min(100,o.avance))+'%;background:'+c+'"></i></div>'+
          '<div class="row"><span>'+esc(o.resp)+'</span><b>'+esc(o.monto)+'</b></div>'+
          '<div class="row"><span>'+esc(o.zone)+'</span></div>'+
          '<button class="fotos" data-act="fotos" data-id="'+o.id+'">'+o.fotos.length+' fotos &nbsp;Abrir sesión</button>'+
        '</div></div>';
    }).join('');
    document.getElementById('obras').innerHTML=html||'<p class="empty">Sin obras todavía. Agrega la primera.</p>';
  }

  function renderSelects(){
    var tSel=document.getElementById('f-tipo'), eSel=document.getElementById('f-estado');
    var tv=tSel.value||'Todos', ev=eSel.value||'Todos';
    tSel.innerHTML='<option>Todos</option>'+TIPOS.map(function(t){return '<option>'+t+'</option>';}).join('');
    eSel.innerHTML='<option>Todos</option>'+ESTADOS_E.map(function(t){return '<option>'+t+'</option>';}).join('');
    tSel.value=tv; eSel.value=ev;
    var oSel=document.getElementById('e-obra');
    oSel.innerHTML='<option value="">General</option>'+obrasActivas().map(function(o){return '<option value="'+o.id+'">'+esc(o.name)+'</option>';}).join('');
  }

  function renderEntradas(){
    var t=document.getElementById('f-tipo').value, e=document.getElementById('f-estado').value;
    var rows=state.entradas.slice().sort(function(a,b){return b.fecha.localeCompare(a.fecha);})
      .filter(function(x){return (t==='Todos'||x.tipo===t)&&(e==='Todos'||x.estado===e);});
    document.getElementById('entradas').innerHTML=rows.map(function(x){
      var o=obraById(x.obra); var c=ECOL[x.estado]||'#64748b';
      var nf=o?o.fotos.length:0;
      return '<tr>'+
        '<td class="f">'+fmtFecha(x.fecha)+'</td>'+
        '<td><span class="tipo">'+esc(x.tipo)+'</span></td>'+
        '<td style="font-weight:600">'+esc(x.act)+'</td>'+
        '<td>'+esc(x.resp)+'</td>'+
        (o?'<td><button class="link" data-act="fotos" data-id="'+o.id+'">'+esc(o.name)+'</button></td>':'<td>General</td>')+
        '<td>'+nf+' fotos</td>'+
        '<td><span class="pill" style="background:'+c+'">'+esc(x.estado)+'</span></td>'+
        
      '</tr>';
    }).join('');
    document.getElementById('entradas-vacio').style.display=rows.length?'none':'block';
  }

  function runHooks(){
    (window.VIGIA_HOOKS||[]).forEach(function(f){ try{ f(); }catch(e){ console.error(e); } });
  }
  function renderAll(){ renderObras(); renderArchivo(); renderSelects(); renderEntradas(); renderMap(); renderAreas(); renderAreaCtl(); if(fotosObra && document.getElementById('m-fotos').classList.contains('open')) renderSesion(); runHooks(); }

  /* ---------- modales ---------- */
  function openModal(id){ document.getElementById(id).classList.add('open'); document.body.classList.add('modal-open'); }
  function closeModals(){ document.querySelectorAll('.modal.open').forEach(function(m){m.classList.remove('open');}); document.body.classList.remove('modal-open'); editingObra=null; fotosObra=null; }

  /* ---------- confirmacion propia (no depende de window.confirm) ---------- */
  var confirmacionPendiente=null;
  function pedirConfirmacion(opts){
    confirmacionPendiente=opts;
    document.getElementById('mc-titulo').textContent=opts.titulo||'Confirmar';
    document.getElementById('mc-texto').textContent=opts.texto||'';
    document.getElementById('mc-aceptar').textContent=opts.etiqueta||'Aceptar';
    document.getElementById('mc-respaldo').hidden=!opts.respaldo;
    openModal('m-confirm');
  }
  function cerrarConfirmacion(){
    document.getElementById('m-confirm').classList.remove('open');
    if(!document.querySelector('.modal.open')) document.body.classList.remove('modal-open');
    confirmacionPendiente=null;
  }
  document.getElementById('mc-cancelar').addEventListener('click', cerrarConfirmacion);
  document.getElementById('mc-aceptar').addEventListener('click', function(){
    var c=confirmacionPendiente;
    cerrarConfirmacion();
    if(c && c.onAceptar) c.onAceptar();
  });
  document.getElementById('mc-respaldo').addEventListener('click', function(){
    if(confirmacionPendiente && confirmacionPendiente.respaldo) confirmacionPendiente.respaldo();
  });

  /* ---------- respaldo de una obra (JSON con fotos y bitacora) ---------- */
  function descargarRespaldo(obraId){
    var o=obraById(obraId); if(!o) return;
    var paquete={
      version:'VIGIA respaldo 1',
      exportado:new Date().toISOString(),
      obra:o,
      entradasBitacora:state.entradas.filter(function(x){ return x.obra===obraId; })
    };
    var blob=new Blob([JSON.stringify(paquete,null,2)],{type:'application/json'});
    var url=URL.createObjectURL(blob);
    var enlace=document.createElement('a');
    enlace.href=url;
    enlace.download='respaldo-'+o.code+'-'+new Date().toISOString().slice(0,10)+'.json';
    document.body.appendChild(enlace);
    enlace.click();
    setTimeout(function(){ URL.revokeObjectURL(url); enlace.remove(); },1000);
  }

  function openObraForm(id){
    var f=document.getElementById('f-obra'); f.reset();
    editingObra=id||null;
    document.getElementById('mo-title').textContent=id?'Editar obra':'Nueva obra';
    if(id){
      var o=obraById(id);
      ['name','code','sub','zone','coords','resp','monto','avance'].forEach(function(k){ f.elements[k].value=o[k]; });
      f.elements.estado.value=o.estado;
    }
    fillLugares(id?obraById(id).lugar:'');
    openModal('m-obra');
  }

  function openFotos(id){
    fotosObra=id; renderFotos(); openModal('m-fotos');
  }
  function renderFotos(){ renderSesion(); runHooks(); }

  /* comprime la imagen antes de guardarla */
  function comprimir(file){
    return new Promise(function(res,rej){
      var r=new FileReader();
      r.onerror=rej;
      r.onload=function(){
        var img=new Image();
        img.onerror=rej;
        img.onload=function(){
          var max=1280, w=img.width, h=img.height;
          var k=Math.min(1,max/Math.max(w,h));
          var c=document.createElement('canvas');
          c.width=Math.round(w*k); c.height=Math.round(h*k);
          c.getContext('2d').drawImage(img,0,0,c.width,c.height);
          res(c.toDataURL('image/jpeg',0.82));
        };
        img.src=r.result;
      };
      r.readAsDataURL(file);
    });
  }

  /* ---------- eventos ---------- */
  document.addEventListener('click', function(e){
    if(e.target.closest('[data-close]')){ closeModals(); return; }
    if(e.target.classList.contains('modal')){ closeModals(); return; }
    var b=e.target.closest('[data-act]'); if(!b) return;
    var act=b.dataset.act, id=b.dataset.id;

    if(act==='add-obra') openObraForm(null);
    else if(act==='edit-obra') openObraForm(id);
    else if(act==='menu-obra'){
      var menu=b.parentNode.querySelector('.menu-lista');
      var abierto=!menu.hidden;
      cerrarMenus();
      menu.hidden=abierto;
    }
    else if(act==='del-obra'){
      var o=obraById(id);
      cerrarMenus();
      if(o) pedirConfirmacion({
        titulo:'Archivar obra',
        texto:'"'+o.name+'" dejará de aparecer en la lista, el mapa y el cronograma. Sus datos y su bitácora se conservan y puedes recuperarla desde Obras archivadas.',
        etiqueta:'Archivar',
        onAceptar:function(){
          o.archivada=true;
          if(fotosObra===id) fotosObra=null;
          save(); renderAll();
        }
      });
    }
    else if(act==='recuperar-obra'){
      var r=obraById(id);
      if(r){ r.archivada=false; save(); renderAll(); }
    }
    else if(act==='borrar-obra'){
      var d=obraById(id);
      if(d) pedirConfirmacion({
        titulo:'Eliminar obra definitivamente',
        texto:'Se eliminarán "'+d.name+'" con sus fotos, evidencias, equipos, herramientas, almacén y notas. La bitácora conserva el historial. Esta acción no se puede deshacer.',
        etiqueta:'Eliminar definitivamente',
        respaldo:function(){ descargarRespaldo(id); },
        onAceptar:function(){
          state.obras=state.obras.filter(function(x){return x.id!==id;});
          if(fotosObra===id) fotosObra=null;
          save(); renderAll();
        }
      });
    }
    else if(act==='fotos') openFotos(id);
    else if(act==='del-foto'){
      var ob=obraById(fotosObra);
      if(ob){ ob.fotos=ob.fotos.filter(function(f){return f.id!==id;}); save(); renderFotos(); renderAll(); }
    }
    else if(act==='acciones'){ openModal('m-acc'); }
    else if(act==='add-entrada'){
      document.getElementById('f-entrada').reset();
      var now=new Date(); now.setMinutes(now.getMinutes()-now.getTimezoneOffset());
      document.getElementById('f-entrada').elements.fecha.value=now.toISOString().slice(0,16);
      openModal('m-entrada');
    }
    else if(act==='pdf') window.print();
  });

  document.addEventListener('keydown', function(e){ if(e.key==='Escape') closeModals(); });

  var PATRON_CODIGO=/^[A-Za-z0-9-]{2,8}$/;
  var PATRON_COORDS=/^-?\d{1,2}\.\d{1,6},\s*-?\d{1,3}\.\d{1,6}$/;
  var PATRON_MONTO=/^\$?\s?\d[\d.,]*\s?(M|K|mil)?$/i;
  function errorObra(f){
    var nombre=f.elements.name.value.trim();
    var codigo=f.elements.code.value.trim();
    var coords=f.elements.coords.value.trim();
    var monto=f.elements.monto.value.trim();
    var avance=f.elements.avance.value.trim();
    if(!nombre) return 'Escribe el nombre de la obra.';
    if(nombre.length>120) return 'El nombre no puede tener más de 120 caracteres.';
    if(!PATRON_CODIGO.test(codigo)) return 'El código debe tener de 2 a 8 letras, números o guiones.';
    if(coords){
      if(!PATRON_COORDS.test(coords)) return 'Las coordenadas deben tener el formato 18.55, -69.95.';
      var p=coords.split(',').map(Number);
      if(Math.abs(p[0])>90 || Math.abs(p[1])>180) return 'Las coordenadas están fuera de rango.';
    }
    if(monto && !PATRON_MONTO.test(monto)) return 'El monto debe ser un número, por ejemplo 4.82 M.';
    if(avance!=='' && (!/^\d{1,3}$/.test(avance) || Number(avance)>100)) return 'El avance debe ser un número entre 0 y 100.';
    return '';
  }
  document.getElementById('f-obra').addEventListener('submit', function(e){
    e.preventDefault();
    var msg=errorObra(e.target);
    var out=document.getElementById('fo-error');
    if(msg){ if(out) out.textContent=msg; return; }
    if(out) out.textContent='';
    var f=e.target, v={};
    var esNueva=!editingObra;
    ['name','code','sub','zone','coords','resp','monto','estado'].forEach(function(k){ v[k]=f.elements[k].value.trim(); });
    v.avance=Math.max(0,Math.min(100,parseInt(f.elements.avance.value,10)||0));
    v.lugar=f.elements.lugar.value||'';
    var lg=state.lugares.find(function(l){return l.id===v.lugar;});
    if(lg && !v.zone) v.zone=lg.nombre;
    if(editingObra){
      var o=obraById(editingObra); Object.assign(o,v);
    } else {
      v.id=uid('o'); v.fotos=[]; v.evidencias=[]; v.equipos=[]; v.herramientas=[]; v.almacen=[]; v.notas=[]; state.obras.push(v);
    }
    save(); closeModals(); renderAll();
    if(esNueva){
      var tarjeta=document.querySelector('[data-card="'+v.id+'"]');
      if(tarjeta) tarjeta.scrollIntoView({behavior:'smooth', block:'center'});
    }
  });

  document.getElementById('f-entrada').addEventListener('submit', function(e){
    e.preventDefault();
    var f=e.target;
    nuevaEntrada({
      id:uid('e'),
      fecha:f.elements.fecha.value,
      tipo:f.elements.tipo.value,
      act:f.elements.act.value.trim(),
      resp:f.elements.resp.value.trim(),
      obra:f.elements.obra.value,
      estado:f.elements.estado.value
    });
    closeModals();
  });

  document.getElementById('mf-file').addEventListener('change', function(e){
    var files=Array.prototype.slice.call(e.target.files||[]);
    var o=obraById(fotosObra);
    e.target.value='';
    if(!o||!files.length) return;
    Promise.all(files.map(function(file){
      return comprimir(file).then(function(src){ return {id:uid('f'),src:src,name:file.name,fecha:new Date().toISOString()}; });
    })).then(function(nuevas){
      o.fotos=o.fotos.concat(nuevas);
      save(); renderFotos(); renderAll();
    }).catch(function(){ alert('No se pudo leer alguna de las imágenes.'); });
  });

  document.getElementById('f-tipo').addEventListener('change', renderEntradas);
  document.getElementById('f-estado').addEventListener('change', renderEntradas);

  /* ---------- acciones por obra ---------- */
  var ARRK={evidencia:'evidencias',equipo:'equipos',herramienta:'herramientas',almacen:'almacen',nota:'notas'};
  var GEN={
    evidencia:{t:'Evidencia de estado',c:[{n:'estado',l:'Estado',tp:'sel',o:['Avance','Riesgo','Incidencia','Cierre']},{n:'texto',l:'Descripción',tp:'area',full:1,req:1},{n:'foto',l:'Foto (opcional)',tp:'file',full:1}]},
    equipo:{t:'Equipo de trabajo',c:[{n:'nombre',l:'Nombre o cuadrilla',tp:'txt',req:1},{n:'rol',l:'Rol',tp:'txt'},{n:'turno',l:'Turno',tp:'sel',o:['Mañana','Tarde','Noche','Jornada completa']}]},
    herramienta:{t:'Herramienta',c:[{n:'nombre',l:'Herramienta',tp:'txt',req:1},{n:'cant',l:'Cantidad',tp:'num',def:1},{n:'estado',l:'Estado',tp:'sel',o:['Buena','En reparación','Perdida']}]},
    almacen:{t:'Stock de almacén',c:[{n:'material',l:'Material',tp:'txt',req:1},{n:'cant',l:'Cantidad',tp:'num',def:0},{n:'unidad',l:'Unidad',tp:'txt',def:'u'},{n:'minimo',l:'Mínimo',tp:'num',def:0}]},
    nota:{t:'Bloc de notas',c:[{n:'texto',l:'Nota',tp:'area',full:1,req:1}]}
  };
  var genTipo=null;

  function abrirEntrada(){
    closeModals();
    var f=document.getElementById('f-entrada'); f.reset();
    var now=new Date(); now.setMinutes(now.getMinutes()-now.getTimezoneOffset());
    f.elements.fecha.value=now.toISOString().slice(0,16);
    openModal('m-entrada');
  }
  function openGen(tipo,obraId){
    genTipo=tipo;
    var cfg=GEN[tipo];
    document.getElementById('mg-title').textContent=cfg.t;
    document.getElementById('mg-sub').textContent='Se registrará también en la bitácora legal.';
    var h='<label>Obra<select class="sel" name="obra">'+obrasActivas().map(function(o){
      return '<option value="'+o.id+'"'+(o.id===obraId?' selected':'')+'>'+esc(o.name)+'</option>';
    }).join('')+'</select></label>';
    cfg.c.forEach(function(c){
      var cls=c.full?' class="full"':'';
      var req=c.req?' required':'';
      if(c.tp==='sel') h+='<label'+cls+'>'+esc(c.l)+'<select class="sel" name="'+c.n+'">'+c.o.map(function(x){return '<option>'+esc(x)+'</option>';}).join('')+'</select></label>';
      else if(c.tp==='area') h+='<label'+cls+'>'+esc(c.l)+'<textarea class="inp" rows="3" name="'+c.n+'"'+req+'></textarea></label>';
      else if(c.tp==='file') h+='<label'+cls+'>'+esc(c.l)+'<input class="inp" type="file" accept="image/*" name="'+c.n+'"></label>';
      else if(c.tp==='num') h+='<label'+cls+'>'+esc(c.l)+'<input class="inp" type="number" min="0" name="'+c.n+'" value="'+(c.def||0)+'"'+req+'></label>';
      else h+='<label'+cls+'>'+esc(c.l)+'<input class="inp" name="'+c.n+'" value="'+esc(c.def||'')+'"'+req+'></label>';
    });
    document.getElementById('mg-campos').innerHTML=h;
    openModal('m-gen');
  }
  function cerrarGen(){
    document.getElementById('m-gen').classList.remove('open');
    if(!document.querySelector('.modal.open')) document.body.classList.remove('modal-open');
    genTipo=null;
  }
  function registrarBitacora(tipo,o,v){
    var tipoB='ACTA', est='Aprobado', act='';
    if(tipo==='evidencia'){
      act='Evidencia ('+v.estado+'): '+v.texto;
      if(v.estado==='Riesgo'||v.estado==='Incidencia'){ tipoB='OBSERVACIÓN'; est='Pendiente'; }
    } else if(tipo==='equipo'){
      act='Equipo: '+v.nombre+(v.rol?' - '+v.rol:'')+(v.turno?' ('+v.turno+')':'');
    } else if(tipo==='herramienta'){
      act='Herramienta: '+v.nombre+' x '+v.cant+' - '+v.estado;
      if(v.estado==='Perdida'){ tipoB='NO CONFORMIDAD'; est='Crítica'; }
      else if(v.estado==='En reparación'){ tipoB='OBSERVACIÓN'; est='Pendiente'; }
    } else if(tipo==='almacen'){
      var bajo=v.cant<=v.minimo;
      act='Almacén: '+v.material+' - '+v.cant+' '+v.unidad+(bajo?' | BAJO MÍNIMO':'');
      if(bajo){ tipoB='OBSERVACIÓN'; est='Pendiente'; }
    } else {
      act='Nota: '+v.texto;
    }
    nuevaEntrada({id:uid('e'), fecha:new Date().toISOString(), tipo:tipoB, act:act+' - '+o.name, resp:responsable(), obra:o.id, estado:est});
  }

  document.getElementById('f-gen').addEventListener('submit', function(e){
    e.preventDefault();
    var f=e.target, tipo=genTipo, cfg=GEN[tipo];
    if(!tipo) return;
    var o=obraById(f.elements.obra.value);
    if(!o){ alert('Selecciona una obra.'); return; }
    var v={};
    cfg.c.forEach(function(c){
      if(c.tp==='file') return;
      var val=String(f.elements[c.n].value||'').trim();
      v[c.n]= c.tp==='num' ? (parseFloat(val)||0) : val;
    });
    function guardar(fotoId){
      var item=Object.assign({id:uid(tipo.slice(0,3)), fecha:new Date().toISOString()}, v);
      if(fotoId) item.fotoId=fotoId;
      o[ARRK[tipo]].push(item);
      registrarBitacora(tipo,o,v);
      save(); cerrarGen(); renderAll();
    }
    var fileEl=f.elements.foto;
    var file=(tipo==='evidencia' && fileEl && fileEl.files && fileEl.files[0]) ? fileEl.files[0] : null;
    if(file){
      comprimir(file).then(function(src){
        var fid=uid('f');
        o.fotos.push({id:fid, src:src, name:file.name, fecha:new Date().toISOString()});
        guardar(fid);
      }).catch(function(){ alert('No se pudo leer la imagen.'); });
    } else {
      guardar(null);
    }
  });

  /* ---------- sesion de obra ---------- */
  function renderSesion(){
    var o=obraById(fotosObra); if(!o) return;
    document.getElementById('mf-title').textContent='Sesión de obra - '+o.name;
    document.getElementById('mf-sub').textContent=[o.zone, o.coords, o.estado, 'avance '+o.avance+'%'].filter(Boolean).join(', ');

    var items=[];
    o.evidencias.forEach(function(x){ items.push({f:x.fecha,t:'Evidencia',d:x.estado+': '+x.texto}); });
    o.equipos.forEach(function(x){ items.push({f:x.fecha,t:'Equipo',d:x.nombre+(x.turno?' ('+x.turno+')':'')}); });
    o.herramientas.forEach(function(x){ items.push({f:x.fecha,t:'Herramienta',d:x.nombre+' x '+x.cant+' - '+x.estado}); });
    o.almacen.forEach(function(x){ items.push({f:x.fecha,t:'Almacén',d:x.material+' - '+x.cant+' '+x.unidad}); });
    o.notas.forEach(function(x){ items.push({f:x.fecha,t:'Nota',d:x.texto}); });
    o.fotos.forEach(function(x){ items.push({f:x.fecha,t:'Foto',d:x.name}); });
    items.sort(function(a,b){ return String(b.f||'').localeCompare(String(a.f||'')); });
    document.getElementById('ses-act').innerHTML = items.length
      ? items.slice(0,6).map(function(it){
          return '<div class="act-row"><span class="mono-s">'+(it.f?fmtFecha(it.f):'-')+'</span><span class="tg">'+it.t+'</span><span>'+esc(it.d)+'</span></div>';
        }).join('')
      : '<p class="empty-s">Aún no hay actividad en esta obra.</p>';

    function fila(arr,nombre,texto){
      return o[arr].length ? o[arr].map(function(x){
        return '<div class="srow"><span>'+texto(x)+'</span><button class="icon-s" data-del="'+arr+'" data-id="'+x.id+'" title="Eliminar">Eliminar</button></div>';
      }).join('') : '<p class="empty-s">Sin registros.</p>';
    }
    document.getElementById('ses-evidencias').innerHTML=fila('evidencias','',function(x){
      return '<b>'+esc(x.estado)+'</b> | '+esc(x.texto)+(x.fotoId?' (con foto)':'');
    });
    document.getElementById('ses-equipos').innerHTML=fila('equipos','',function(x){
      return '<b>'+esc(x.nombre)+'</b>'+(x.rol?' | '+esc(x.rol):'')+(x.turno?' | '+esc(x.turno):'');
    });
    document.getElementById('ses-herramientas').innerHTML=fila('herramientas','',function(x){
      return esc(x.nombre)+' x '+x.cant+' | <b>'+esc(x.estado)+'</b>';
    });
    document.getElementById('ses-almacen').innerHTML=fila('almacen','',function(x){
      var bajo=x.cant<=x.minimo;
      return esc(x.material)+' - <b>'+x.cant+' '+esc(x.unidad)+'</b>'+(bajo?' <span class="low">bajo mínimo</span>':'');
    });
    document.getElementById('ses-notas').innerHTML=fila('notas','',function(x){ return esc(x.texto); });

    var ub=document.getElementById('ses-ubic');
    if(ub) ub.innerHTML = o.area
      ? '<div class="srow"><span>Área marcada | '+o.area.length+' vértices</span><span class="mono-s">'+esc(o.coords||'')+'</span></div>'
      : '<p class="empty-s">Sin área en el mapa. Usa "Marcar área en GPS".</p>';
    var bt=document.getElementById('btn-area-ses');
    if(bt) bt.dataset.id=o.id;
    var grid=document.getElementById('mf-grid');
    grid.innerHTML=o.fotos.map(function(f,i){
      return '<div class="ph1"><img src="'+f.src+'" alt=""><span class="lbl">Foto '+(i+1)+'</span>'+
        '<span class="lbl2">'+esc(f.name)+'</span>'+
        '<button class="rm" data-act="del-foto" data-id="'+f.id+'">Eliminar</button>'+
        '<button class="rm gps-btn" data-act="gps-foto" data-id="'+f.id+'" style="'+(f.gps?'background:#2563eb':'')+'">'+(f.gps?'En GPS':'Al GPS')+'</button></div>';
    }).join('');
    document.getElementById('mf-empty').style.display=o.fotos.length?'none':'block';
    runHooks();
  }

  document.addEventListener('click', function(e){
    var acc=e.target.closest('[data-acc]');
    if(acc){
      var a=acc.dataset.acc;
      closeModals();
      if(a==='entrada') abrirEntrada(); else if(a==='obra') openObraForm(null); else openGen(a,null);
      return;
    }
    var sa=e.target.closest('[data-sesacc]');
    if(sa){ openGen(sa.dataset.sesacc, fotosObra); return; }
    if(e.target.closest('[data-close-gen]')){ cerrarGen(); return; }
    var del=e.target.closest('[data-del]');
    if(del && fotosObra){
      var ob=obraById(fotosObra);
      if(ob){
        var arr=del.dataset.del, rid=del.dataset.id;
        pedirConfirmacion({
          titulo:'Eliminar registro',
          texto:'Este registro se eliminará de la sesión de obra.',
          etiqueta:'Eliminar',
          onAceptar:function(){
            ob[arr]=ob[arr].filter(function(x){ return x.id!==rid; });
            save(); renderAll();
          }
        });
      }
      return;
    }
    var gp=e.target.closest('[data-act="gps-foto"]');
    if(gp && fotosObra){
      var ob2=obraById(fotosObra);
      var ph=ob2 && ob2.fotos.find(function(f){ return f.id===gp.dataset.id; });
      if(ph){ ph.gps=!ph.gps; save(); renderAll(); }
      return;
    }
  });

  state=load();
  renderAll();
  if(!almacenamientoDisponible()) avisar(MENSAJE_SIN_ALMACENAMIENTO, true);
  /* ---------- ajustes ---------- */
  var AKEY='vigia-ajustes';
  var DEF={tema:'claro',mapa:'calles',verMapa:true,avisosCriticos:true,recordatorios:false,compartirUbic:true,altaPrecision:true,usuario:{nombre:'',cargo:'',correo:'',empresa:'',telefono:''}};
  var ajustes=Object.assign({},DEF);
  try{ var ra=localStorage.getItem(AKEY); if(ra) Object.assign(ajustes, JSON.parse(ra)); }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
  function guardarAjustes(){
    try{ localStorage.setItem(AKEY, JSON.stringify(ajustes)); }
    catch(e){ avisar(MENSAJE_SIN_ALMACENAMIENTO, true); }
  }
  function aplicarAjustes(){
    document.body.classList.toggle('dark', ajustes.tema==='oscuro');
    document.getElementById('gps-sec').style.display = ajustes.verMapa ? '' : 'none';
    if(map) cambiarCapa();
    if(map && ajustes.verMapa) setTimeout(function(){ map.invalidateSize(); }, 50);
  }
  function bytesDe(k){ try{ var v=localStorage.getItem(k); return v?new Blob([v]).size:0; }catch(e){ return 0; } }
  function tamano(n){ return n<1024 ? n+' B' : (n/1024).toFixed(1)+' KB'; }
  function responsable(){
    var u=ajustes.usuario||{};
    if(!u.nombre) return 'Sin usuario registrado';
    return u.cargo ? u.nombre+' ('+u.cargo+')' : u.nombre;
  }
  function leerAjustesDelFormulario(){
    var f=document.getElementById('f-ajustes');
    return {
      tema:f.elements.tema.value,
      mapa:f.elements.mapa.value,
      verMapa:f.elements.verMapa.checked,
      avisosCriticos:f.elements.avisosCriticos.checked,
      recordatorios:f.elements.recordatorios.checked,
      compartirUbic:f.elements.compartirUbic.checked,
      altaPrecision:f.elements.altaPrecision.checked,
      usuario:{
        nombre:f.elements.nombre.value.trim(),
        cargo:f.elements.cargo.value,
        correo:f.elements.correo.value.trim(),
        empresa:f.elements.empresa.value.trim(),
        telefono:f.elements.telefono.value.trim()
      }
    };
  }
  function aplicarDesdeFormulario(){
    ajustes=leerAjustesDelFormulario();
    guardarAjustes();
    aplicarAjustes();
    var e=document.getElementById('ajustes-estado');
    if(e) e.textContent='Cambios guardados a las '+new Date().toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit'});
  }
  function renderAjustes(){
    var f=document.getElementById('f-ajustes');
    var u=ajustes.usuario||DEF.usuario;
    f.elements.nombre.value=u.nombre||'';
    f.elements.cargo.value=u.cargo||'';
    f.elements.correo.value=u.correo||'';
    f.elements.empresa.value=u.empresa||'';
    f.elements.telefono.value=u.telefono||'';
    f.elements.tema.value=ajustes.tema;
    f.elements.mapa.value=ajustes.mapa;
    f.elements.verMapa.checked=!!ajustes.verMapa;
    f.elements.avisosCriticos.checked=!!ajustes.avisosCriticos;
    f.elements.recordatorios.checked=!!ajustes.recordatorios;
    f.elements.compartirUbic.checked=!!ajustes.compartirUbic;
    f.elements.altaPrecision.checked=!!ajustes.altaPrecision;
    var nf=state.obras.reduce(function(a,o){return a+o.fotos.length;},0);
    var conFotos=state.obras.filter(function(o){return o.fotos.length;}).length;
    document.getElementById('st-uso').textContent=tamano(bytesDe(KEY)+bytesDe(AKEY));
    document.getElementById('st-fotos').textContent=nf+' fotos en '+conFotos+' obras';
    document.getElementById('st-entradas').textContent=state.entradas.length+' entradas';
    document.getElementById('ajustes-estado').textContent='';
  }
  function abrirAjustes(){ renderAjustes(); openModal('m-ajustes'); }
  document.getElementById('f-ajustes').addEventListener('change', aplicarDesdeFormulario);
  document.getElementById('f-ajustes').addEventListener('submit', function(e){
    e.preventDefault();
    aplicarDesdeFormulario();
    closeModals();
  });
  document.addEventListener('click', function(e){
    var s=e.target.closest('[data-set]'); if(!s) return;
    var a=s.dataset.set;
    if(a==='borrar-fotos'){
      pedirConfirmacion({
        titulo:'Eliminar fotos',
        texto:'Se eliminarán todas las fotos de todas las obras.',
        etiqueta:'Eliminar fotos',
        onAceptar:function(){
          state.obras.forEach(function(o){ o.fotos=[]; });
          save(); renderAll(); renderAjustes();
        }
      });
    } else if(a==='borrar-todo'){
      pedirConfirmacion({
        titulo:'Borrar datos del navegador',
        texto:'Se borrarán obras, bitácora, fotos y ajustes de este navegador.',
        etiqueta:'Borrar todo',
        onAceptar:function(){
          try{ localStorage.removeItem(KEY); localStorage.removeItem(AKEY); }catch(err){ /* el almacenamiento del navegador puede no estar disponible */ }
          state=seed(); ajustes=Object.assign({},DEF);
          save(); aplicarAjustes(); renderAll(); renderAjustes();
        }
      });
    }
  });

  /* ---------- mapa GPS ---------- */
  var map=null, capa=null, marcadores={}, miPos=null;
  var CAPAS={
    calles:{url:'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr:'&copy; OpenStreetMap'},
    satelite:{url:'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr:'Imagery &copy; Esri'}
  };
  function cambiarCapa(){
    if(!map||typeof L==='undefined') return;
    var c=CAPAS[ajustes.mapa]||CAPAS.calles;
    if(capa) map.removeLayer(capa);
    capa=L.tileLayer(c.url,{attribution:c.attr,maxZoom:19}).addTo(map);
  }
  function parseCoords(s){
    var p=String(s||'').split(',').map(function(x){return parseFloat(x);});
    if(p.length<2||isNaN(p[0])||isNaN(p[1])) return null;
    return [p[0],p[1]];
  }
  function initMap(){
    var msg=document.getElementById('gps-msg');
    if(typeof L==='undefined'){
      msg.textContent='El mapa necesita conexión a internet para cargar.';
      return;
    }
    map=L.map('gps-map').setView([18.7,-69.9],8);
    cambiarCapa();
  }
  function enfocarTarjeta(id){
    var el=document.querySelector('[data-card="'+id+'"]');
    if(!el) return;
    el.scrollIntoView({behavior:'smooth',block:'center'});
    el.classList.add('flash');
    setTimeout(function(){ el.classList.remove('flash'); },1400);
  }
  function renderMap(){
    if(!map) return;
    var vivos={}, vivasFotos={};
    state.obras.forEach(function(o){
      if(o.archivada) return;
      var ll=parseCoords(o.coords);
      if(!ll) return;
      vivos[o.id]=true;
      if(marcadores[o.id]){
        marcadores[o.id].setLatLng(ll).setTooltipContent(esc(o.name)+' - '+esc(o.estado)+(o.zone?'<br>'+esc(o.zone):''));
      } else {
        var m=L.marker(ll).addTo(map).bindTooltip(esc(o.name)+' - '+esc(o.estado)+(o.zone?'<br>'+esc(o.zone):''));
        m.on('click', function(){ enfocarTarjeta(o.id); });
        marcadores[o.id]=m;
      }
      (o.fotos||[]).forEach(function(f){
        if(!f.gps) return;
        var key='ph_'+f.id; vivasFotos[key]=true;
        if(marcadores[key]){
          marcadores[key].setLatLng(ll);
        } else {
          var icon=L.divIcon({className:'', html:'<img class="pin-foto" src="'+f.src+'" alt="">', iconSize:[44,44], iconAnchor:[22,22]});
          marcadores[key]=L.marker(ll,{icon:icon}).addTo(map).bindTooltip(esc(f.name)+' - '+esc(o.name));
        }
      });
    });
    Object.keys(marcadores).forEach(function(id){
      var esFoto=id.indexOf('ph_')===0;
      var vivo= esFoto ? vivasFotos[id] : vivos[id];
      if(!vivo){ map.removeLayer(marcadores[id]); delete marcadores[id]; }
    });
    var lista=document.getElementById('gps-list');
    lista.innerHTML=obrasActivas().map(function(o){
      var c=COL[o.estado]||'#64748b';
      var nf=(o.fotos||[]).filter(function(f){return f.gps;}).length;
      return '<button data-gps="'+o.id+'"><span class="badge" style="background:'+c+'">'+esc(o.code)+'</span><span><b>'+esc(o.name)+'</b><div class="gc">'+(o.coords?esc(o.coords):'Sin coordenadas')+(nf?', '+nf+' fotos en GPS':'')+'</div></span></button>';
    }).join('')||'<p class="muted">Sin obras.</p>';
  }
  function miUbicacion(){
    var msg=document.getElementById('gps-msg');
    if(!ajustes.compartirUbic){ msg.textContent='El uso de tu ubicación está desactivado en Ajustes, sección Privacidad.'; return; }
    if(!navigator.geolocation){ msg.textContent='Este navegador no permite obtener la ubicación.'; return; }
    if(!map){ return; }
    msg.textContent='Buscando tu ubicación...';
    navigator.geolocation.getCurrentPosition(function(pos){
      var ll=[pos.coords.latitude,pos.coords.longitude];
      if(miPos){ miPos.setLatLng(ll); }
      else { miPos=L.circleMarker(ll,{radius:8,color:'#fff',weight:2,fillColor:'#2563eb',fillOpacity:1}).addTo(map).bindTooltip('Tu ubicación'); }
      map.setView(ll,14);
      msg.textContent='Ubicación actual: '+ll[0].toFixed(5)+', '+ll[1].toFixed(5)+' (precisión de '+Math.round(pos.coords.accuracy)+' m)';
    }, function(err){
      msg.textContent='No se pudo obtener la ubicación: '+err.message;
    }, {enableHighAccuracy:!!ajustes.altaPrecision, timeout:10000});
  }

  document.addEventListener('click', function(e){
    var g=e.target.closest('[data-gps]');
    if(g && map){
      var ob=obraById(g.dataset.gps), ll=ob&&parseCoords(ob.coords);
      if(ll){ map.setView(ll,12); if(marcadores[ob.id]) marcadores[ob.id].openTooltip(); }
      enfocarTarjeta(g.dataset.gps);
      return;
    }
    var b=e.target.closest('[data-act="geo"],[data-act="ajustes"]'); if(!b) return;
    if(b.dataset.act==='geo') miUbicacion();
    else abrirAjustes();
  });

  /* Al elegir una obra en el selector del GPS, el mapa se centra en su ubicacion. */
  document.getElementById('ga-obra').addEventListener('change', function(){
    var ob=obraById(this.value);
    var msg=document.getElementById('gps-msg');
    if(!ob || !map) return;
    var ll=parseCoords(ob.coords);
    if(!ll){ msg.textContent='"'+ob.name+'" no tiene coordenadas. Edítela para agregarlas.'; return; }
    map.setView(ll,15);
    if(marcadores[ob.id]) marcadores[ob.id].openTooltip();
    msg.textContent=ob.name+': '+(ob.zone||'sin zona')+' ('+ob.coords+')';
  });

  initMap();
  renderMap();
  aplicarAjustes();
  var rz=null;
  window.addEventListener('resize', function(){
    clearTimeout(rz);
    rz=setTimeout(function(){ if(map) map.invalidateSize(); }, 150);
  });


  /* ---------- areas por obra en el mapa ---------- */
  var areaDraft=null, areaLayers={};
  function setMsgArea(txt){ var m=document.getElementById('gps-msg'); if(m) m.textContent=txt; }
  function renderAreaCtl(){
    var sel=document.getElementById('ga-obra'); if(!sel) return;
    var v=sel.value;
    sel.innerHTML=obrasActivas().map(function(o){
      return '<option value="'+o.id+'">'+esc(o.name)+(o.area?' (área)':'')+'</option>';
    }).join('') || '<option value="">Sin obras</option>';
    if(v && obraById(v)) sel.value=v;
  }
  function renderAreas(){
    if(!map) return;
    Object.keys(areaLayers).forEach(function(id){
      var o=obraById(id);
      if(!o || !o.area || o.archivada){ map.removeLayer(areaLayers[id]); delete areaLayers[id]; }
    });
    state.obras.forEach(function(o){
      if(o.archivada || !o.area || o.area.length<3) return;
      var c=COL[o.estado]||'#2563eb';
      if(areaLayers[o.id]){
        areaLayers[o.id].setLatLngs(o.area).setStyle({color:c,fillColor:c}).setTooltipContent(esc(o.name)+' - '+esc(o.zone));
      } else {
        var p=L.polygon(o.area,{color:c,fillColor:c,fillOpacity:0.2,weight:2}).addTo(map).bindTooltip(esc(o.name)+' - '+esc(o.zone));
        p.on('click', function(){ enfocarTarjeta(o.id); });
        areaLayers[o.id]=p;
      }
    });
  }
  function actualizarBarraArea(){
    var bar=document.getElementById('gps-area');
    if(!areaDraft){ bar.style.display='none'; return; }
    var o=obraById(areaDraft.obraId);
    document.getElementById('ga-txt').textContent='Marcando área de '+(o?o.name:'obra')+' | '+areaDraft.pts.length+' puntos (mínimo 3)';
    bar.style.display='flex';
  }
  function limpiarBorrador(){
    if(areaDraft && areaDraft.line && map) map.removeLayer(areaDraft.line);
    areaDraft=null;
    actualizarBarraArea();
  }
  function iniciarArea(obraId){
    var o=obraById(obraId);
    if(!o){ alert('Selecciona una obra.'); return; }
    if(!map){ alert('El mapa no está disponible.'); return; }
    limpiarBorrador();
    areaDraft={obraId:o.id, pts:[], line:L.polyline([], {color:COL[o.estado]||'#2563eb', dashArray:'6 4', weight:2}).addTo(map)};
    actualizarBarraArea();
    setMsgArea('Toca el mapa para marcar los vértices del sector de '+o.name+'.');
    var sec=document.getElementById('gps-sec');
    if(sec) sec.scrollIntoView({behavior:'smooth', block:'start'});
  }
  function puntoArea(ll){
    if(!areaDraft) return;
    areaDraft.pts.push([ll.lat, ll.lng]);
    areaDraft.line.setLatLngs(areaDraft.pts);
    actualizarBarraArea();
  }
  function cerrarArea(){
    if(!areaDraft) return;
    if(areaDraft.pts.length<3){ alert('Marca al menos 3 puntos para formar el área.'); return; }
    var o=obraById(areaDraft.obraId);
    if(!o){ limpiarBorrador(); return; }
    o.area=areaDraft.pts.slice();
    if(!parseCoords(o.coords)){
      var la=0, ln=0;
      o.area.forEach(function(p){ la+=p[0]; ln+=p[1]; });
      o.coords=(la/o.area.length).toFixed(5)+', '+(ln/o.area.length).toFixed(5);
    }
    var nombre=o.name;
    limpiarBorrador();
    save(); renderAll();
    setMsgArea('Área guardada para '+nombre+'. Queda en el mapa aunque cierres la app.');
  }
  function deshacerPunto(){
    if(!areaDraft || !areaDraft.pts.length) return;
    areaDraft.pts.pop();
    areaDraft.line.setLatLngs(areaDraft.pts);
    actualizarBarraArea();
  }
  function quitarArea(obraId){
    var o=obraById(obraId);
    if(!o||!o.area){ alert('Esta obra no tiene área marcada.'); return; }
    pedirConfirmacion({
      titulo:'Quitar área',
      texto:'Se quitará el área de '+o.name+' en el mapa.',
      etiqueta:'Quitar área',
      onAceptar:function(){ delete o.area; save(); renderAll(); }
    });
  }
  if(map){
    map.on('click', function(e){ if(areaDraft) puntoArea(e.latlng); });
  }

  document.addEventListener('click', function(e){
    var ga=e.target.closest('[data-garea]');
    if(!ga) return;
    var a=ga.dataset.garea;
    var sel=document.getElementById('ga-obra');
    if(a==='iniciar'){
      var id=ga.dataset.id || (sel && sel.value);
      if(ga.dataset.id){ closeModals(); }
      iniciarArea(id);
    }
    else if(a==='borrar'){ quitarArea(sel && sel.value); }
    else if(a==='deshacer'){ deshacerPunto(); }
    else if(a==='cerrar'){ cerrarArea(); }
    else if(a==='cancelar'){ limpiarBorrador(); setMsgArea(''); }
  });


  /* ---------- lugares (sectores, barrios, calles) ---------- */
  function fillLugares(sel){
    var s=document.getElementById('fo-lugar'); if(!s) return;
    s.innerHTML='<option value="">- Sin lugar -</option>'+state.lugares.map(function(l){
      return '<option value="'+l.id+'">'+esc(l.tipo)+': '+esc(l.nombre)+'</option>';
    }).join('');
    s.value=sel||'';
  }
  function renderLugares(){
    var box=document.getElementById('lug-list');
    var orden={Sector:1,Barrio:2,Calle:3};
    var ls=state.lugares.slice().sort(function(a,b){ return (orden[a.tipo]||9)-(orden[b.tipo]||9) || a.nombre.localeCompare(b.nombre); });
    box.innerHTML=ls.length? ls.map(function(l){
      var usos=state.obras.filter(function(o){return o.lugar===l.id;}).length;
      return '<div class="lug-row"><span><b>'+esc(l.nombre)+'</b><small>'+esc(l.tipo)+' | '+usos+' obra(s)</small></span>'+
        '<button class="icon-s" data-lug-del="'+l.id+'" title="Eliminar">Eliminar</button></div>';
    }).join('') : '<p class="empty-s">Sin lugares. Agrega el primero.</p>';
  }
  function openLugares(){ renderLugares(); openModal('m-lug'); }
  document.getElementById('f-lug').addEventListener('submit', function(e){
    e.preventDefault();
    var f=e.target;
    var nombre=f.elements.nombre.value.trim();
    if(!nombre) return;
    state.lugares.push({id:uid('l'), tipo:f.elements.tipo.value, nombre:nombre});
    f.elements.nombre.value='';
    save(); renderLugares(); renderAll();
  });
  document.getElementById('lug-list').addEventListener('click', function(e){
    var b=e.target.closest('[data-lug-del]'); if(!b) return;
    var l=state.lugares.find(function(x){return x.id===b.dataset.lugDel;});
    if(!l) return;
    pedirConfirmacion({
      titulo:'Eliminar lugar',
      texto:'Se eliminará "'+l.nombre+'" de la lista de lugares.',
      etiqueta:'Eliminar',
      onAceptar:function(){
        state.lugares=state.lugares.filter(function(x){return x.id!==l.id;});
        save(); renderLugares();
      }
    });
  });
  document.addEventListener('click', function(e){
    if(e.target.closest('[data-act="lugares"]')) openLugares();
  });
  window.VIGIA={
    estado:function(){ return state; },
    avisar:avisar,
    obrasActivas:obrasActivas,
    mapa:function(){ return map; },
    entradas:function(){ return state.entradas; },
    responsable:responsable,
    ubicacionPermitida:function(){ return !!ajustes.compartirUbic; },
    ajustesAltaPrecision:function(){ return !!ajustes.altaPrecision; },
    guardarEntradas:function(){ save(); renderAll(); },
    confirmar:function(opciones){ pedirConfirmacion(opciones); },
    reemplazarEstado:function(nuevo){ state=normalizeState(nuevo); save(); renderAll(); },
    mostrarEstado:function(texto){ var e=document.getElementById('ajustes-estado'); if(e) e.textContent=texto; },
    reiniciar:function(){ state=seed(); save(); renderAll(); },
    guardar:function(){ save(); },
    refrescar:function(){ renderAll(); },
    obraSesion:function(){ return fotosObra; }
  };

  /* ---------- restaurar una obra desde su respaldo ---------- */
  function restaurarObra(texto){
    var paquete=null;
    try{ paquete=JSON.parse(texto); }catch(e){ return 'El archivo no es un respaldo válido.'; }
    if(!paquete || paquete.version!=='VIGIA respaldo 1' || !paquete.obra || !paquete.obra.id || !paquete.obra.name){
      return 'El archivo no es un respaldo de obra de VIGIA.';
    }
    if(state.obras.some(function(o){ return o.id===paquete.obra.id; })){
      return 'Ya existe una obra con ese identificador. Archívela o elimínela antes de restaurar.';
    }
    var obra=paquete.obra;
    ['fotos','evidencias','equipos','herramientas','almacen','notas'].forEach(function(k){
      if(!Array.isArray(obra[k])) obra[k]=[];
    });
    obra.archivada=false;
    state.obras.push(obra);
    save();
    renderAll();
    return 'Obra "'+obra.name+'" restaurada. Las entradas de bitácora del respaldo no se vuelven a agregar, porque la bitácora no admite cambios y su cadena de firmas quedaría rota.';
  }
  document.addEventListener('click', function(e){
    var b=e.target.closest('[data-set="restaurar-obra"]');
    if(!b) return;
    var archivo=document.getElementById('rest-archivo');
    var estado=document.getElementById('ajustes-estado');
    if(!archivo || !archivo.files || !archivo.files[0]){ if(estado) estado.textContent='Selecciona primero un archivo de respaldo.'; return; }
    var lector=new FileReader();
    lector.onload=function(){ if(estado) estado.textContent=restaurarObra(lector.result); };
    lector.onerror=function(){ if(estado) estado.textContent='No se pudo leer el archivo.'; };
    lector.readAsText(archivo.files[0]);
  });
})();
