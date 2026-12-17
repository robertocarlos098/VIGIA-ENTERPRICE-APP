(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function fechaHora(iso){
    if(window.VIGIA_PREFS) return VIGIA_PREFS.fechaHora(iso);
    var d=new Date(iso);
    if(!iso || isNaN(d.getTime())) return 'Sin fecha';
    function p(n){ return ('0'+n).slice(-2); }
    return p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes());
  }

  /* Une toda la actividad de una obra en una sola linea de tiempo. */
  function historialDe(obra){
    var items=[];
    (obra.evidencias||[]).forEach(function(x){ items.push({f:x.fecha, t:'Evidencia', d:x.estado+': '+x.texto}); });
    (obra.equipos||[]).forEach(function(x){ items.push({f:x.fecha, t:'Equipo', d:x.nombre+(x.rol?', '+x.rol:'')+(x.turno?' ('+x.turno+')':'')}); });
    (obra.herramientas||[]).forEach(function(x){ items.push({f:x.fecha, t:'Herramienta', d:x.nombre+' x '+x.cant+': '+x.estado}); });
    (obra.almacen||[]).forEach(function(x){ items.push({f:x.fecha, t:'Almacén', d:x.material+': '+x.cant+' '+x.unidad}); });
    (obra.notas||[]).forEach(function(x){ items.push({f:x.fecha, t:'Nota', d:x.texto}); });
    (obra.fotos||[]).forEach(function(x){ items.push({f:x.fecha, t:'Foto', d:x.name}); });
    V.entradas().forEach(function(e){
      if(e.obra===obra.id) items.push({f:e.fecha, t:'Bitácora', d:e.act+' ('+e.estado+')'});
    });
    return items.sort(function(a,b){ return String(b.f||'').localeCompare(String(a.f||'')); });
  }

  var sesion=document.getElementById('m-fotos');
  var antes=document.getElementById('ses-cron');
  if(sesion && antes){
    var bloque=document.createElement('div');
    bloque.className='sec';
    bloque.id='ses-historial';
    bloque.innerHTML='<div class="sh"><h4>Historial de la obra</h4><span class="cr-muted" id="hist-total"></span></div><div id="hist-lista" class="hist-lista"></div>';
    antes.parentNode.insertBefore(bloque, antes);
  }

  function pintar(){
    var lista=document.getElementById('hist-lista');
    if(!lista) return;
    var id=V.obraSesion();
    var obra=id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
    if(!obra){ lista.innerHTML=''; return; }
    var items=historialDe(obra);
    document.getElementById('hist-total').textContent=items.length+(items.length===1?' registro':' registros');
    lista.innerHTML=items.length ? items.map(function(it){
      return '<div class="hist-fila"><span class="mono-s">'+fechaHora(it.f)+'</span><span class="tg">'+esc(it.t)+'</span><span>'+esc(it.d)+'</span></div>';
    }).join('') : '<p class="empty-s">Aún no hay actividad en esta obra.</p>';
  }

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
