(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function obraActual(){
    var id=V.obraSesion();
    return id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
  }
  function dinero(n){
    var moneda=window.VIGIA_PREFS ? VIGIA_PREFS.get().moneda : 'RD$';
    var cifra=Number(n||0).toLocaleString('es-DO',{minimumFractionDigits:2, maximumFractionDigits:2});
    return moneda==='ninguna' ? cifra : moneda+' '+cifra;
  }
  function identificador(p){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
  function gastado(partida){
    return (partida.gastos||[]).reduce(function(s,g){ return s+Number(g.monto||0); },0);
  }
  function estadoPartida(partida){
    var total=Number(partida.presupuesto)||0;
    if(total<=0) return {porcentaje:0, texto:'Sin presupuesto', color:'#64748b'};
    var pct=gastado(partida)/total*100;
    if(pct>100) return {porcentaje:pct, texto:'Excedido', color:'#b91c1c'};
    if(pct>=90) return {porcentaje:pct, texto:'Cerca del límite', color:'#b45309'};
    return {porcentaje:pct, texto:'En orden', color:'#15803d'};
  }

  var ancla=document.getElementById('ses-incidencias') || document.getElementById('ses-asistencia') || document.getElementById('ses-historial') || document.getElementById('ses-cron');
  var bloque=document.createElement('div');
  bloque.className='sec';
  bloque.id='ses-presupuesto';
  bloque.innerHTML=
    '<div class="sh"><h4>Presupuesto por partida</h4><span class="cr-muted" id="pre-total"></span></div>'+
    '<form id="pre-form" class="ax-form">'+
      '<label>Nombre de la partida<input class="inp" name="nombre" maxlength="120" required></label>'+
      '<label>Presupuesto<input class="inp" type="number" name="presupuesto" min="0" step="0.01" required></label>'+
      '<p class="err-form full" id="pre-error" role="alert"></p>'+
      '<div class="fbtns full"><button type="submit" class="btn blue">Agregar partida</button></div>'+
    '</form>'+
    '<div id="pre-lista" class="ax-lista"></div>';
  if(ancla) ancla.parentNode.insertBefore(bloque, ancla);

  function pintar(){
    var o=obraActual();
    var cont=document.getElementById('pre-lista');
    if(!cont) return;
    if(!o){ cont.innerHTML=''; return; }
    var partidas=o.presupuesto||[];
    var total=partidas.reduce(function(s,p){ return s+(Number(p.presupuesto)||0); },0);
    var gastadoTotal=partidas.reduce(function(s,p){ return s+gastado(p); },0);
    document.getElementById('pre-total').textContent=dinero(gastadoTotal)+' de '+dinero(total);
    cont.innerHTML=partidas.length ? partidas.map(function(p){
      var e=estadoPartida(p);
      var ancho=Math.min(100, Math.round(e.porcentaje));
      var gastos=(p.gastos||[]).map(function(g){
        return '<div class="cr-muted">'+esc(g.concepto)+': '+dinero(g.monto)+'</div>';
      }).join('');
      return '<div class="ax-fila">'+
        '<div><b>'+esc(p.nombre)+'</b> - presupuesto '+dinero(p.presupuesto)+' - gastado '+dinero(gastado(p))+
        ' <span class="pill" style="background:'+e.color+'">'+esc(e.texto)+'</span></div>'+
        '<div class="ax-barra"><span style="width:'+ancho+'%;background:'+e.color+'"></span></div>'+
        gastos+
        '<div class="ax-cierre"><input class="inp" type="text" data-pre-concepto="'+esc(p.id)+'" maxlength="120" placeholder="Concepto del gasto">'+
        '<input class="inp" type="number" min="0" step="0.01" data-pre-monto="'+esc(p.id)+'" placeholder="Monto">'+
        '<button type="button" class="btn sm" data-pre-gasto="'+esc(p.id)+'">Registrar gasto</button></div>'+
      '</div>';
    }).join('') : '<p class="empty-s">Sin partidas. Agregue la primera partida del presupuesto.</p>';
  }

  document.getElementById('pre-form').addEventListener('submit', function(e){
    e.preventDefault();
    var o=obraActual();
    var f=e.target;
    var err=document.getElementById('pre-error');
    if(!o){ err.textContent='Abra primero una obra.'; return; }
    var nombre=f.elements.nombre.value.trim();
    var monto=Number(f.elements.presupuesto.value);
    if(!nombre){ err.textContent='Escriba el nombre de la partida.'; return; }
    if(!(monto>0)){ err.textContent='El presupuesto debe ser mayor que cero.'; return; }
    err.textContent='';
    o.presupuesto=(o.presupuesto||[]).concat([{id:identificador('p'), nombre:nombre, presupuesto:monto, gastos:[]}]);
    f.reset();
    V.guardarEntradas();
    pintar();
  });

  document.getElementById('pre-lista').addEventListener('click', function(e){
    var b=e.target.closest('[data-pre-gasto]');
    if(!b) return;
    var o=obraActual();
    if(!o) return;
    var partida=(o.presupuesto||[]).find(function(p){ return p.id===b.dataset.preGasto; });
    if(!partida) return;
    var concepto=document.querySelector('[data-pre-concepto="'+partida.id+'"]').value.trim();
    var monto=Number(document.querySelector('[data-pre-monto="'+partida.id+'"]').value);
    if(!concepto){ V.mostrarEstado('Escriba el concepto del gasto.'); return; }
    if(!(monto>0)){ V.mostrarEstado('El monto del gasto debe ser mayor que cero.'); return; }
    partida.gastos=(partida.gastos||[]).concat([{id:identificador('g'), fecha:new Date().toISOString(), concepto:concepto, monto:monto}]);
    V.guardarEntradas();
    var e2=estadoPartida(partida);
    if(e2.porcentaje>=90){
      V.avisar('Atención: "'+partida.nombre+'" está en '+Math.round(e2.porcentaje)+'% de su presupuesto.', false);
    }
    pintar();
  });

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
