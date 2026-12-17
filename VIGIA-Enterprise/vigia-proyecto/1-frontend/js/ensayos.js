(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.VIGIA_BITACORA) return;

  /* Tipos de ensayo con sus limites. min o max vacios significan sin limite en ese sentido. */
  var TIPOS={
    'Resistencia a compresión del concreto (MPa)':{unidad:'MPa', min:21, max:null},
    'Asentamiento del concreto (cm)':{unidad:'cm', min:5, max:10},
    'Límite de fluencia del acero (MPa)':{unidad:'MPa', min:420, max:null}
  };

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function obraActual(){
    var id=V.obraSesion();
    return id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
  }
  function identificador(p){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
  function fecha(iso){
    return window.VIGIA_PREFS ? VIGIA_PREFS.fechaCorta(iso) : String(iso||'').slice(0,10);
  }
  function cumple(valor, tipo){
    var t=TIPOS[tipo];
    if(t.min!==null && valor<t.min) return false;
    if(t.max!==null && valor>t.max) return false;
    return true;
  }
  function limiteTexto(tipo){
    var t=TIPOS[tipo];
    if(t.min!==null && t.max!==null) return t.min+' a '+t.max+' '+t.unidad;
    if(t.min!==null) return 'mínimo '+t.min+' '+t.unidad;
    return 'máximo '+t.max+' '+t.unidad;
  }

  var ancla=document.getElementById('ses-presupuesto') || document.getElementById('ses-incidencias') || document.getElementById('ses-historial') || document.getElementById('ses-cron');
  var opciones=Object.keys(TIPOS).map(function(t){ return '<option>'+esc(t)+'</option>'; }).join('');
  var bloque=document.createElement('div');
  bloque.className='sec';
  bloque.id='ses-ensayos';
  bloque.innerHTML=
    '<div class="sh"><h4>Ensayos de calidad</h4><span class="cr-muted" id="ens-resumen"></span></div>'+
    '<form id="ens-form" class="ax-form">'+
      '<label class="full">Tipo de ensayo<select class="sel" name="tipo">'+opciones+'</select></label>'+
      '<label>Muestra o referencia<input class="inp" name="muestra" maxlength="80" required></label>'+
      '<label>Valor obtenido<input class="inp" type="number" name="valor" step="0.01" required></label>'+
      '<label>Fecha del ensayo<input class="inp" type="date" name="fecha" required></label>'+
      '<label>Laboratorio o responsable<input class="inp" name="responsable" maxlength="120" required></label>'+
      '<p class="err-form full" id="ens-error" role="alert"></p>'+
      '<div class="fbtns full"><button type="submit" class="btn blue">Registrar ensayo</button></div>'+
    '</form>'+
    '<div id="ens-lista" class="ax-lista"></div>';
  if(ancla) ancla.parentNode.insertBefore(bloque, ancla);

  function pintar(){
    var o=obraActual();
    var cont=document.getElementById('ens-lista');
    if(!cont) return;
    if(!o){ cont.innerHTML=''; return; }
    var lista=(o.ensayos||[]).slice().reverse();
    var fallidos=lista.filter(function(x){ return !x.cumple; }).length;
    document.getElementById('ens-resumen').textContent=lista.length+' ensayos, '+fallidos+' no cumplen';
    cont.innerHTML=lista.length ? lista.map(function(x){
      var color=x.cumple ? '#15803d' : '#b91c1c';
      return '<div class="ax-fila">'+
        '<div><span class="pill" style="background:'+color+'">'+(x.cumple?'Cumple':'No cumple')+'</span> <b>'+esc(x.tipo)+'</b> - '+fecha(x.fecha)+'</div>'+
        '<div>Muestra '+esc(x.muestra)+': obtenido '+esc(x.valor)+' '+esc(TIPOS[x.tipo].unidad)+' (norma: '+esc(limiteTexto(x.tipo))+')</div>'+
        '<div class="cr-muted">Responsable: '+esc(x.responsable)+'</div>'+
      '</div>';
    }).join('') : '<p class="empty-s">Sin ensayos registrados en esta obra.</p>';
  }

  document.getElementById('ens-form').addEventListener('submit', function(e){
    e.preventDefault();
    var o=obraActual();
    var f=e.target;
    var err=document.getElementById('ens-error');
    if(!o){ err.textContent='Abra primero una obra.'; return; }
    var tipo=f.elements.tipo.value;
    var valor=Number(f.elements.valor.value);
    if(f.elements.valor.value===''||isNaN(valor)){ err.textContent='Indique el valor obtenido.'; return; }
    if(!f.elements.fecha.value){ err.textContent='Indique la fecha del ensayo.'; return; }
    err.textContent='';
    var ok=cumple(valor, tipo);
    var registro={
      id:identificador('n'),
      fecha:f.elements.fecha.value,
      tipo:tipo,
      muestra:f.elements.muestra.value.trim(),
      valor:valor,
      cumple:ok,
      responsable:f.elements.responsable.value.trim()
    };
    o.ensayos=(o.ensayos||[]).concat([registro]);
    if(!ok){
      V.entradas().push(window.VIGIA_BITACORA.firmar({
        id:identificador('b'), fecha:new Date().toISOString(), tipo:'NO CONFORMIDAD', clase:'Ensayo',
        act:'Ensayo no cumple: '+tipo+', muestra '+registro.muestra+' (obtenido '+valor+' '+TIPOS[tipo].unidad+', norma '+limiteTexto(tipo)+')',
        resp:registro.responsable, obra:o.id, estado:'Crítica', refiere:null, adjunto:null
      }));
    }
    V.guardarEntradas();
    f.reset();
    pintar();
  });

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
