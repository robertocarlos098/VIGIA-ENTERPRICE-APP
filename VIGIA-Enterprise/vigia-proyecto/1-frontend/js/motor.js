(function(){
  var KEY='vigia-obras-v2', COLA_KEY='vigia-cola', SRV_KEY='vigia-servidor', CLAVE_KEY='vigia-clave';
  var LOG=[], COLA=[], ULTIMO={ok:true, avisos:[]}, SRV={estado:'desconocido', hora:''}, tEstado=null;

  /* ---------- servidor ---------- */
  function base(){
    var g=null; try{ g=localStorage.getItem(SRV_KEY); }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
    if(g && g.trim()) return g.trim().replace(/\/$/,'');
    return location.protocol.indexOf('http')===0 ? '' : 'http://localhost:3000';
  }
  function api(ruta, opts){
    opts=opts||{};
    var c=new AbortController(); var to=setTimeout(function(){ c.abort(); }, 6000);
    var o={method:opts.method||'GET', headers:{'Content-Type':'application/json'}, signal:c.signal};
    var clave=(function(){ try{ return sessionStorage.getItem('vigia-sesion') || claveGuardada(); }catch(e){ return claveGuardada(); } })();
    if(clave) o.headers['Authorization']='Bearer '+clave;
    if(opts.body!==undefined) o.body=opts.body;
    return fetch(base()+ruta, o).then(function(r){
      clearTimeout(to);
      if(!r.ok){
        return r.json().catch(function(){ return {}; }).then(function(cuerpo){
          var err=new Error(cuerpo.error||('HTTP '+r.status));
          err.status=r.status;
          throw err;
        });
      }
      return r.json();
    }, function(err){ clearTimeout(to); throw err; });
  }
  function claveGuardada(){
    try{ return (localStorage.getItem(CLAVE_KEY)||'').trim(); }catch(e){ return ''; }
  }
  function marcarServidor(estado){
    SRV.estado=estado; SRV.hora=new Date().toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit'});
    try{ var s=document.getElementById('srv-estado'); if(s) s.textContent = estado==='conectado'?'Conectado '+SRV.hora : 'Sin conexión'; }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
    try{ pintarEstado(); }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
  }
  function cargarCola(){ try{ COLA=JSON.parse(localStorage.getItem(COLA_KEY)||'[]'); }catch(e){ COLA=[]; } }
  function guardarCola(){ try{ localStorage.setItem(COLA_KEY, JSON.stringify(COLA.slice(-300))); }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ } }
  function vaciarCola(){
    if(!COLA.length) return Promise.resolve();
    var item=COLA[0];
    return api('/api/accion',{method:'POST', body:JSON.stringify(item)}).then(function(){
      COLA.shift(); guardarCola(); return vaciarCola();
    });
  }
  function enviarEstado(){
    var s=null; try{ s=localStorage.getItem(KEY); }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
    if(!s) return;
    api('/api/estado',{method:'PUT', body:s}).then(function(){
      marcarServidor('conectado'); return vaciarCola();
    }).catch(function(err){
      if(err && err.status===409 && window.VIGIA){ window.VIGIA.avisar(err.message); return; }
      marcarServidor('sin conexión');
    });
  }
  function programarEstado(){ clearTimeout(tEstado); tEstado=setTimeout(enviarEstado, 400); }

  /* acción -> servidor; si falla, queda en cola */
  function accion(nombre, detalle){
    var item={accion:nombre, detalle:detalle||{}, pagina:'VIGIA', hora:new Date().toISOString()};
    api('/api/accion',{method:'POST', body:JSON.stringify(item)}).then(function(){
      marcarServidor('conectado');
    }).catch(function(){
      COLA.push(item); guardarCola(); marcarServidor('sin conexión');
    });
    anotar(''+((detalle&&detalle.boton)||nombre)+'  servidor: '+nombre);
  }

  /* ---------- auditoria de conexiones ---------- */
  function anotar(txt){
    var h=new Date().toLocaleTimeString('es-DO',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    LOG.unshift(h+'  '+txt); if(LOG.length>40) LOG.length=40;
    pintarEstado();
  }
  function auditar(){
    var avisos=[], st=null;
    try{ st=JSON.parse(localStorage.getItem(KEY)); }catch(e){ st=null; }
    if(!st){ ULTIMO={ok:true,avisos:[],vacio:true}; pintarEstado(); return; }
    var obras=Array.isArray(st.obras)?st.obras:[], lugares=Array.isArray(st.lugares)?st.lugares:[], entradas=Array.isArray(st.entradas)?st.entradas:[];
    var ids={}; obras.forEach(function(o){ ids[o.id]=true; });
    var lids={}; lugares.forEach(function(l){ lids[l.id]=true; });
    var ARR=['fotos','evidencias','equipos','herramientas','almacen','notas'];
    obras.forEach(function(o){
      ARR.forEach(function(k){ if(!Array.isArray(o[k])) avisos.push('"'+o.name+'": falta la lista '+k); });
      if(o.area && (!Array.isArray(o.area)||o.area.length<3)) avisos.push('"'+o.name+'": el área tiene menos de 3 puntos');
      if(o.lugar && !lids[o.lugar]) avisos.push('"'+o.name+'": su lugar ya no existe en la lista de lugares');
      (o.fotos||[]).forEach(function(f){ if(f.gps && !o.coords && !o.area) avisos.push('"'+o.name+'": foto en GPS sin ubicación'); });
      (o.evidencias||[]).forEach(function(x){ if(x.fotoId && !(o.fotos||[]).some(function(f){return f.id===x.fotoId;})) avisos.push('"'+o.name+'": evidencia con foto que ya no existe'); });
    });
    var huerfanas=entradas.filter(function(e){ return e.obra && !ids[e.obra]; }).length;
    ULTIMO={ok:avisos.length===0, avisos:avisos, historial:huerfanas, obras:obras.length, entradas:entradas.length, lugares:lugares.length,
      fotos:obras.reduce(function(a,o){return a+(o.fotos||[]).length;},0),
      areas:obras.filter(function(o){return o.area;}).length,
      gps:obras.reduce(function(a,o){return a+(o.fotos||[]).filter(function(f){return f.gps;}).length;},0)};
    pintarEstado();
  }

  /* ---------- estado del motor (se muestra solo dentro de Ajustes) ---------- */
  function pintarEstado(){
    var cont=document.getElementById('motor-estado');
    if(!cont) return;
    var servidor = SRV.estado==='conectado' ? 'Conectado' : (SRV.estado==='sin conexión' ? 'Sin conexión' : 'Comprobando');
    var datos = ULTIMO.vacio ? 'Sin datos' : (ULTIMO.ok ? 'Conectados' : ULTIMO.avisos.length+' aviso(s)');
    cont.innerHTML=
      '<div class="set-info"><span>Servidor</span><b>'+servidor+'</b></div>'+
      '<div class="set-info"><span>Acciones pendientes</span><b>'+COLA.length+'</b></div>'+
      '<div class="set-info"><span>Relación de datos</span><b>'+datos+'</b></div>'+
      '<div class="set-btns">'+
        '<button type="button" class="btn" data-motor="sincronizar">Sincronizar ahora</button>'+
        '<button type="button" class="btn" data-motor="auditar">Revisar datos</button>'+
      '</div>';
  }
  /* Reemplaza los datos de este navegador por los guardados en el servidor, tras confirmar. */
  function cargarDelServidor(){
    if(!window.VIGIA) return;
    api('/api/estado').then(function(r){
      if(!r.estado){ window.VIGIA.mostrarEstado('El servidor todavía no tiene datos guardados.'); return; }
      window.VIGIA.confirmar({
        titulo:'Cargar datos del servidor',
        texto:'Los datos de este navegador se reemplazarán por los guardados en el servidor. Antes de continuar, descargue un respaldo de cada obra que le interese conservar.',
        etiqueta:'Cargar datos',
        onAceptar:function(){
          window.VIGIA.reemplazarEstado(r.estado);
          window.VIGIA.mostrarEstado('Datos cargados desde el servidor.');
          anotar('Carga desde el servidor');
        }
      });
    }).catch(function(){
      if(window.VIGIA) window.VIGIA.mostrarEstado('No se pudo conectar con el servidor.');
    });
  }
  document.addEventListener('click', function(e){
    var b=e.target.closest('[data-motor]');
    if(!b) return;
    if(b.dataset.motor==='auditar'){ auditar(); anotar('Revisión de datos'); }
    if(b.dataset.motor==='sincronizar'){ enviarEstado(); anotar('Sincronización manual'); }
    if(b.dataset.motor==='cargar'){ cargarDelServidor(); }
  });

  /* ---------- observa botones, formularios y subidas ---------- */
  var SEL='button, [data-act], [data-acc], [data-sesacc], [data-garea], [data-set], [data-del], [data-lug-del], [data-gps], [data-close], [data-close-gen]';
  function nombreAccion(b){
    return b.dataset.act || b.dataset.acc || b.dataset.sesacc || b.dataset.garea || b.dataset.set || b.dataset.del || b.dataset.lugDel || 'clic';
  }
  document.addEventListener('click', function(e){
    var b=e.target.closest(SEL); if(!b) return;
    var set=b.dataset.set;
    if(set==='probar-servidor'){
      api('/api/salud').then(function(){ marcarServidor('conectado'); anotar('Servidor responde'); })
        .catch(function(){ marcarServidor('sin conexión'); anotar('Servidor no responde'); });
      return;
    }
    var texto=(b.getAttribute('title')||b.getAttribute('aria-label')||(b.textContent||'').replace(/\s+/g,' ').trim()||'botón').slice(0,48);
    var obra=b.dataset.id || (window.VIGIA ? window.VIGIA.obraSesion() : null) || null;
    accion(nombreAccion(b), {boton:texto, obra:obra});
  }, true);
  document.addEventListener('submit', function(e){
    if(e.target.id==='f-ajustes') return;
    accion('guardar_'+(e.target.id||'formulario').replace(/^f-/,''), {formulario:e.target.id||''});
  }, true);
  document.addEventListener('change', function(e){
    var el=e.target;
    if(el && el.type==='file' && el.files && el.files.length){
      var nombres=Array.prototype.slice.call(el.files).map(function(f){return f.name;});
      accion('subir_fotos', {cantidad:el.files.length, archivos:nombres, obra:(window.VIGIA ? window.VIGIA.obraSesion() : null)});
    }
    if(el && el.form && el.form.id==='f-ajustes' && el.name==='servidor'){ /* se guarda al enviar Ajustes */ }
  }, true);
  document.getElementById('f-ajustes') && document.getElementById('f-ajustes').addEventListener('submit', function(e){
    var v=e.target.elements.servidor; if(!v) return;
    try{ localStorage.setItem(SRV_KEY, v.value.trim()); }catch(err){ /* el almacenamiento del navegador puede no estar disponible */ }
    var cl=e.target.elements.clave;
    if(cl){ try{ localStorage.setItem(CLAVE_KEY, cl.value.trim()); }catch(err){ /* el almacenamiento del navegador puede no estar disponible */ } }
    setTimeout(enviarEstado, 50);
  });

  /* cada cambio guardado en la app se sincroniza con el servidor */
  var setItemOrig=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){
    setItemOrig.call(this,k,v);
    if(k===KEY){ setTimeout(auditar,0); programarEstado(); }
  };

  /* al abrir la página: cargar cola, comprobar servidor y auditar */
  cargarCola();
  try{ var sv=localStorage.getItem(SRV_KEY); var inp=document.querySelector('#f-ajustes [name="servidor"]'); if(inp && sv) inp.value=sv; }catch(e){ /* el almacenamiento del navegador puede no estar disponible */ }
  setTimeout(function(){ auditar(); enviarEstado(); },0);

  window.MOTOR_VIGIA={
    auditar:auditar, estado:function(){ return ULTIMO; }, actividad:function(){ return LOG.slice(); },
    servidor:function(){ return SRV; }, pendientes:function(){ return COLA.slice(); }, sincronizar:enviarEstado
  };
})();
