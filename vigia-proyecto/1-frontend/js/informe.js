(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var DIA=86400000;
  var CLAVE_AVISOS='vigia-avisos-ok';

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
  function formatear(s){
    var d=aFecha(s);
    if(!d) return '-';
    return ('0'+d.getDate()).slice(-2)+'/'+('0'+(d.getMonth()+1)).slice(-2)+'/'+d.getFullYear();
  }
  function mismoDia(iso){
    var d=new Date(iso);
    return !isNaN(d.getTime()) && d.toDateString()===new Date().toDateString();
  }
  function textoDias(n){
    if(n<0) return 'vencido hace '+(-n)+' día(s)';
    if(n===0) return 'vence hoy';
    return 'vence en '+n+' día(s)';
  }

  /* ---------- informe diario ---------- */
  function seccion(titulo, contenido){
    return '<section class="ir-sec"><h3>'+titulo+'</h3>'+contenido+'</section>';
  }
  function lista(items){
    if(!items.length) return '<p class="ir-vacio">Sin registros.</p>';
    return '<ul class="ir-lista">'+items.map(function(i){ return '<li>'+i+'</li>'; }).join('')+'</ul>';
  }

  function construirInforme(){
    var estado=V.estado();
    var obras=(estado.obras||[]).filter(function(o){ return !o.archivada; });
    var fecha=new Date().toLocaleDateString('es-DO',{weekday:'long', day:'2-digit', month:'long', year:'numeric'});

    var resumen=seccion('Resumen',
      '<p>Obras registradas: <b>'+obras.length+'</b>. '+
      'Entradas de bitácora de hoy: <b>'+(estado.entradas||[]).filter(function(x){ return mismoDia(x.fecha); }).length+'</b>.</p>');

    var bloques=obras.map(function(o){
      var evidencias=(o.evidencias||[]).filter(function(x){ return mismoDia(x.fecha); });
      var equipos=o.equipos||[];
      var herramientas=(o.herramientas||[]).filter(function(x){ return x.estado!=='Buena'; });
      var bajoMinimo=(o.almacen||[]).filter(function(x){ return Number(x.cant)<=Number(x.minimo); });
      var notas=(o.notas||[]).filter(function(x){ return mismoDia(x.fecha); });
      var venc=(o.vencimientos||[]).filter(function(v){
        var d=aFecha(v.fecha); return d && diasHasta(d)<=30;
      });

      var datos='<p><b>'+esc(o.name)+'</b> ('+esc(o.code)+') | '+esc(o.zone||'')+'<br>'+
        'Estado: '+esc(o.estado)+' | Avance: '+esc(o.avance)+'% | Responsable: '+esc(o.resp||'-')+'<br>'+
        'Inicio: '+formatear(o.cronoInicio)+' | Entrega: '+formatear(o.cronoEntrega)+' | Fotos: '+(o.fotos||[]).length+'</p>';

      return '<article class="ir-obra">'+
        '<h2>'+esc(o.name)+'</h2>'+datos+
        seccion('Evidencias de estado de hoy', lista(evidencias.map(function(x){
          return '<b>'+esc(x.estado)+':</b> '+esc(x.texto);
        })))+
        seccion('Equipos de trabajo ('+equipos.length+')', lista(equipos.map(function(x){
          return esc(x.nombre)+(x.rol?' | '+esc(x.rol):'')+(x.turno?' | '+esc(x.turno):'');
        })))+
        seccion('Herramientas con incidencia', lista(herramientas.map(function(x){
          return esc(x.nombre)+' x '+esc(x.cant)+' | '+esc(x.estado);
        })))+
        seccion('Almacén bajo mínimo', lista(bajoMinimo.map(function(x){
          return esc(x.material)+': '+esc(x.cant)+' '+esc(x.unidad)+' (mínimo '+esc(x.minimo)+')';
        })))+
        seccion('Notas de hoy', lista(notas.map(function(x){ return esc(x.texto); })))+
        seccion('Vencimientos en 30 días o menos', lista(venc.map(function(v){
          var n=diasHasta(aFecha(v.fecha));
          return '<b>'+esc(v.tipo)+':</b> '+esc(v.nombre)+' | '+formatear(v.fecha)+' | '+textoDias(n);
        })))+
      '</article>';
    }).join('');

    return '<header class="ir-cab"><h1>Informe diario de obras</h1><p>'+esc(fecha)+'</p></header>'+
      resumen+bloques;
  }

  function imprimirInforme(){
    var cont=document.getElementById('informe-impresion');
    if(!cont) return;
    cont.innerHTML=construirInforme();
    document.body.classList.add('imprimiendo-informe');
    try{
      window.print();
    } finally {
      document.body.classList.remove('imprimiendo-informe');
      cont.innerHTML='';
    }
  }

  /* ---------- avisos de vencimiento ---------- */
  function avisosPendientes(){
    var ya=[];
    try{ ya=JSON.parse(localStorage.getItem(CLAVE_AVISOS)||'[]'); }catch(e){ ya=[]; }
    var lista=[];
    (V.estado().obras||[]).filter(function(o){ return !o.archivada; }).forEach(function(o){
      (o.vencimientos||[]).forEach(function(v){
        var d=aFecha(v.fecha);
        if(!d) return;
        var n=diasHasta(d);
        if(n<=7 && ya.indexOf(v.id)===-1){
          lista.push({id:v.id, texto:'<b>'+esc(v.tipo)+':</b> '+esc(v.nombre)+' ('+esc(o.name)+') | '+textoDias(n)});
        }
      });
    });
    return lista;
  }
  function pintarAvisos(){
    var cont=document.getElementById('avisos-venc');
    if(!cont) return;
    var lista=avisosPendientes();
    if(!lista.length){ cont.innerHTML=''; return; }
    cont.innerHTML='<div class="av-caja"><div class="av-titulo">Vencimientos próximos o vencidos</div><ul class="av-lista">'+
      lista.map(function(a){ return '<li data-aviso="'+esc(a.id)+'">'+a.texto+'</li>'; }).join('')+
      '</ul><button type="button" class="btn sm" data-aviso-ok="todos">Entendido</button></div>';
  }
  document.addEventListener('click', function(e){
    var ok=e.target.closest('[data-aviso-ok]');
    if(ok){
      var ids=[];
      try{ ids=JSON.parse(localStorage.getItem(CLAVE_AVISOS)||'[]'); }catch(err){ ids=[]; }
      avisosPendientes().forEach(function(a){ if(ids.indexOf(a.id)===-1) ids.push(a.id); });
      try{ localStorage.setItem(CLAVE_AVISOS, JSON.stringify(ids)); }catch(err){ /* el almacenamiento del navegador puede no estar disponible */ }
      pintarAvisos();
      return;
    }
    if(e.target.closest('[data-inf="abrir"]')) imprimirInforme();
  });

  /* ---------- botón del informe ---------- */
  var slot=document.getElementById('informe-slot');
  if(slot) slot.innerHTML='<button type="button" class="btn blue" data-inf="abrir">Informe diario (PDF)</button>';

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintarAvisos]);
  pintarAvisos();
})();
