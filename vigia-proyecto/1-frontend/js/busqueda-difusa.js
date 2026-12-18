(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.VIGIA_FUSE) return;

  var campo=document.getElementById('busq-global');
  var cont=document.getElementById('busq-resultados');
  if(!campo || !cont) return;

  function indice(){
    var items=[];
    V.estado().obras.forEach(function(o){
      items.push({tipo:'Obra', texto:o.name, detalle:(o.code||'')+' '+(o.zone||''), obraId:o.id, archivada:!!o.archivada});
    });
    (V.estado().lugares||[]).forEach(function(l){ items.push({tipo:'Lugar', texto:l.nombre, detalle:l.tipo, lugar:true}); });
    V.entradas().slice(-400).forEach(function(e){ items.push({tipo:'Bitácora', texto:e.act, detalle:e.resp, entradaId:e.id}); });
    return items;
  }

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  campo.addEventListener('input', function(){
    var q=campo.value.trim();
    if(q.length<3) return;
    if(!/Sin resultados/.test(cont.textContent)) return;
    var fuse=new VIGIA_FUSE(indice(), {keys:['texto','detalle'], threshold:0.4, ignoreLocation:true});
    var hallazgos=fuse.search(q).slice(0,10).map(function(r){ return r.item; });
    if(!hallazgos.length) return;
    cont.innerHTML='<p class="empty-s">Coincidencias aproximadas:</p>'+hallazgos.map(function(r){
      return '<div class="busq-item busq-aprox"><span class="bit-clase">'+esc(r.tipo)+'</span> '+esc(r.texto)+
        (r.detalle?'<small>'+esc(r.detalle)+'</small>':'')+'</div>';
    }).join('');
    cont.hidden=false;
  });
})();
