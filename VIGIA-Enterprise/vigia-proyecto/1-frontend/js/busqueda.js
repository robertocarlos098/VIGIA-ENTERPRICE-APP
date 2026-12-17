(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var barra=document.getElementById('bit-superior');
  if(!barra) return;

  var contenedor=document.createElement('div');
  contenedor.className='busqueda-global';
  contenedor.innerHTML=
    '<label class="bit-campo">Buscar en todo<input class="inp" id="busq-global" type="search" placeholder="Obra, lugar, entrada o nota" autocomplete="off"></label>'+
    '<div id="busq-resultados" class="busq-resultados" hidden></div>';
  barra.appendChild(contenedor);

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function coincide(texto, q){ return String(texto||'').toLowerCase().indexOf(q)!==-1; }

  function buscar(q){
    var resultados=[];
    var est=V.estado();
    est.obras.forEach(function(o){
      var campos=[o.name,o.code,o.zone,o.sub,o.resp].join(' ');
      var extra=(o.notas||[]).map(function(x){return x.texto;}).concat((o.evidencias||[]).map(function(x){return x.texto;})).join(' ');
      if(coincide(campos,q)) resultados.push({tipo:'Obra', texto:o.name+(o.archivada?' (archivada)':''), detalle:o.zone||'', obraId:o.id, archivada:!!o.archivada});
      else if(coincide(extra,q)) resultados.push({tipo:'Nota', texto:o.name, detalle:'Contiene el texto buscado', obraId:o.id, archivada:!!o.archivada});
    });
    (est.lugares||[]).forEach(function(l){
      if(coincide(l.nombre,q)) resultados.push({tipo:'Lugar', texto:l.nombre, detalle:l.tipo, lugar:true});
    });
    V.entradas().slice(-400).forEach(function(e){
      if(coincide(e.act+' '+e.resp,q)) resultados.push({tipo:'Bitácora', texto:e.act, detalle:e.resp, entradaId:e.id});
    });
    return resultados.slice(0,30);
  }

  function pintar(){
    var q=document.getElementById('busq-global').value.trim().toLowerCase();
    var cont=document.getElementById('busq-resultados');
    if(q.length<2){ cont.hidden=true; cont.innerHTML=''; return; }
    var lista=buscar(q);
    cont.hidden=false;
    cont.innerHTML=lista.length ? lista.map(function(r,i){
      return '<button type="button" class="busq-item" data-busq="'+i+'"><span class="bit-clase">'+esc(r.tipo)+'</span> '+esc(r.texto)+
        (r.detalle?'<small>'+esc(r.detalle)+'</small>':'')+'</button>';
    }).join('') : '<p class="empty-s">Sin resultados.</p>';
    cont.resultados=lista;
  }

  function abrirResultado(r){
    if(r.obraId){
      if(r.archivada){ V.mostrarEstado('Esta obra está archivada. Recupérela desde Obras archivadas.'); return; }
      var b=document.querySelector('[data-act="fotos"][data-id="'+r.obraId+'"]');
      if(b) b.click();
      return;
    }
    if(r.lugar){
      var l=document.querySelector('[data-act="lugares"]');
      if(l) l.click();
      return;
    }
    if(r.entradaId){
      var filtro=document.getElementById('bit-buscar');
      if(filtro){
        filtro.value=r.texto.slice(0,60);
        filtro.dispatchEvent(new Event('input',{bubbles:true}));
      }
      var tabla=document.getElementById('entradas');
      if(tabla) tabla.scrollIntoView({behavior:'smooth',block:'center'});
    }
  }

  var entrada=document.getElementById('busq-global');
  entrada.addEventListener('input', pintar);
  entrada.addEventListener('keydown', function(e){
    if(e.key==='Escape'){ entrada.value=''; pintar(); }
  });
  document.getElementById('busq-resultados').addEventListener('click', function(e){
    var b=e.target.closest('[data-busq]');
    if(!b) return;
    var cont=document.getElementById('busq-resultados');
    var r=cont.resultados[Number(b.dataset.busq)];
    cont.hidden=true;
    entrada.value='';
    abrirResultado(r);
  });
  document.addEventListener('click', function(e){
    if(!e.target.closest('.busqueda-global')) document.getElementById('busq-resultados').hidden=true;
  });
})();
