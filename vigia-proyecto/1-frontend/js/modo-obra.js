(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var DIA=86400000;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function hoy(){ var d=new Date(); d.setHours(0,0,0,0); return d; }
  function aFecha(s){
    if(!s) return null;
    var p=String(s).split('-');
    if(p.length!==3) return null;
    var d=new Date(Number(p[0]),Number(p[1])-1,Number(p[2]));
    return isNaN(d.getTime())?null:d;
  }
  function diasHasta(d){ return Math.round((d-hoy())/DIA); }
  function nombreObra(id){
    var o=V.estado().obras.find(function(x){ return x.id===id; });
    return o ? o.name : 'General';
  }

  /* Lista de lo que requiere atencion hoy. */
  function pendientes(){
    var lista=[];
    var entradas=V.entradas();
    V.obrasActivas().forEach(function(o){
      (o.vencimientos||[]).forEach(function(v){
        var d=aFecha(v.fecha);
        if(!d) return;
        var n=diasHasta(d);
        if(n>7) return;
        var cuando = n<0 ? 'vencido hace '+(-n)+' día(s)' : (n===0 ? 'vence hoy' : 'vence en '+n+' día(s)');
        lista.push({tipo:'Vencimiento', obra:o.name, obraId:o.id, texto:v.tipo+': '+v.nombre+' ('+cuando+')'});
      });
      var fin=aFecha(o.cronoEntrega);
      if(fin && hoy()>fin && Number(o.avance)<100){
        lista.push({tipo:'Cronograma', obra:o.name, obraId:o.id, texto:'Pasó la fecha de entrega con '+o.avance+'% de avance'});
      }
      (o.almacen||[]).forEach(function(x){
        if(Number(x.cant)<=Number(x.minimo)){
          lista.push({tipo:'Almacén', obra:o.name, obraId:o.id, texto:x.material+': '+x.cant+' '+x.unidad+' (mínimo '+x.minimo+')'});
        }
      });
      (o.incidencias||[]).forEach(function(x){
        if(x.estado!=='Cerrada'){
          lista.push({tipo:'Incidencia', obra:o.name, obraId:o.id, texto:x.severidad+': '+x.descripcion+' (corrige: '+x.responsable+', plazo '+x.plazo+')'});
        }
      });
      (o.herramientas||[]).forEach(function(x){
        if(x.estado!=='Buena'){
          lista.push({tipo:'Herramienta', obra:o.name, obraId:o.id, texto:x.nombre+': '+x.estado});
        }
      });
    });
    entradas.forEach(function(e){
      if(e.estado!=='Pendiente' && e.estado!=='Crítica') return;
      var resuelta=entradas.some(function(r){
        return r.refiere===e.id && (r.clase==='Resolución' || r.clase==='Aprobación');
      });
      if(!resuelta){
        lista.push({tipo:'Bitácora', obra:nombreObra(e.obra), obraId:e.obra, texto:e.act+' (sin resolver)'});
      }
    });
    return lista;
  }

  /* ---------- barra superior y ventana del modo obra ---------- */
  var barra=document.getElementById('bit-superior');
  var boton=document.createElement('button');
  boton.type='button';
  boton.className='btn blue';
  boton.id='mo-abrir';
  boton.textContent='Modo obra';
  if(barra) barra.appendChild(boton);

  var ventana=document.createElement('div');
  ventana.className='modal';
  ventana.id='m-modo';
  ventana.setAttribute('role','dialog');
  ventana.setAttribute('aria-modal','true');
  ventana.innerHTML=
    '<div class="mbox" style="max-width:560px">'+
      '<div class="mhead"><div><h3>Modo obra</h3><p id="mo-fecha"></p></div>'+
      '<button class="close" data-close>Cerrar</button></div>'+
      '<div class="mo-acciones">'+
        '<button type="button" class="mo-btn" data-mo="entrada">Nueva entrada de bitácora</button>'+
        '<button type="button" class="mo-btn" data-mo="foto">Subir foto a una obra</button>'+
        '<button type="button" class="mo-btn" data-mo="obras">Ver obras</button>'+
      '</div>'+
      '<div class="sec"><div class="sh"><h4>Pendientes de hoy</h4></div><div id="mo-pendientes"></div></div>'+
      '<div class="sec" id="mo-obras" hidden></div>'+
    '</div>';
  document.body.appendChild(ventana);

  function pintarPendientes(){
    var lista=pendientes();
    var cont=document.getElementById('mo-pendientes');
    var fecha=new Date().toLocaleDateString('es-DO',{weekday:'long',day:'2-digit',month:'long',year:'numeric'});
    document.getElementById('mo-fecha').textContent=fecha;
    if(!lista.length){
      cont.innerHTML='<p class="empty-s">No hay pendientes.</p>';
      return;
    }
    cont.innerHTML='<ul class="mo-lista">'+lista.map(function(p){
      return '<li><span class="bit-clase">'+esc(p.tipo)+'</span> <b>'+esc(p.obra)+':</b> '+esc(p.texto)+
        (p.obraId?' <button type="button" class="link" data-mo-obra="'+esc(p.obraId)+'">Abrir</button>':'')+'</li>';
    }).join('')+'</ul>';
  }

  function listarObras(){
    var cont=document.getElementById('mo-obras');
    cont.hidden=false;
    cont.innerHTML='<div class="sh"><h4>Obras</h4></div>'+
      V.obrasActivas().map(function(o){
        return '<button type="button" class="mo-btn mo-obra" data-mo-obra="'+esc(o.id)+'">'+esc(o.name)+'<small>'+esc(o.zone||'')+'</small></button>';
      }).join('');
  }

  function cerrarVentana(){
    var c=ventana.querySelector('[data-close]');
    if(c) c.click();
  }
  function abrirSesion(id){
    var b=document.querySelector('[data-act="fotos"][data-id="'+id+'"]');
    if(b) b.click();
  }

  boton.addEventListener('click', function(){
    pintarPendientes();
    document.getElementById('mo-obras').hidden=true;
    ventana.classList.add('open');
    document.body.classList.add('modal-open');
    boton.setAttribute('aria-expanded','true');
  });

  ventana.addEventListener('click', function(e){
    var mo=e.target.closest('[data-mo]');
    if(mo){
      var acc=mo.dataset.mo;
      if(acc==='obras' || acc==='foto'){ listarObras(); return; }
      if(acc==='entrada'){
        cerrarVentana();
        var nueva=document.querySelector('[data-act="acciones"]');
        if(nueva) nueva.click();
        var entrada=document.querySelector('#m-acc [data-acc="entrada"]');
        if(entrada) entrada.click();
      }
      return;
    }
    var ob=e.target.closest('[data-mo-obra]');
    if(ob){
      cerrarVentana();
      abrirSesion(ob.dataset.moObra);
    }
  });

  window.VIGIA_MODO={ pendientes:pendientes };
  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]);
})();
