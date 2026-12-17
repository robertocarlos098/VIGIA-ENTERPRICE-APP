(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var TIPOS=['Permiso','Seguro','Inspección','Certificación','Otro'];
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
  function formatear(s){
    var d=aFecha(s);
    if(!d) return '-';
    return ('0'+d.getDate()).slice(-2)+'/'+('0'+(d.getMonth()+1)).slice(-2)+'/'+d.getFullYear();
  }
  function claseDias(n){
    if(n<0) return 'cr-rojo';
    if(n<=30) return 'cr-amarillo';
    return 'cr-verde';
  }
  function textoDias(n){
    if(n<0) return 'Vencido hace '+(-n)+' día(s)';
    if(n===0) return 'Vence hoy';
    return 'Vence en '+n+' día(s)';
  }

  /* Estado del cronograma comparando el avance real con el tiempo transcurrido */
  function estadoObra(o){
    var ini=aFecha(o.cronoInicio), fin=aFecha(o.cronoEntrega);
    if(!ini || !fin || fin<=ini) return {clave:'sin', texto:'Sin fechas'};
    var t=hoy();
    var total=(fin-ini)/DIA;
    var transcurrido=Math.min(Math.max((t-ini)/DIA,0),total);
    var esperado=Math.round(transcurrido/total*100);
    var real=Number(o.avance)||0;
    if(real>=100) return {clave:'ok', texto:'Terminada'};
    if(t>fin) return {clave:'vencida', texto:'Vencida: pasó la fecha de entrega'};
    if(real<esperado-10) return {clave:'atrasada', texto:'Atrasada: '+real+'% de '+esperado+'% esperado'};
    return {clave:'ok', texto:'A tiempo: '+real+'% de '+esperado+'% esperado'};
  }

  function vencimientosOrdenados(o){
    return (o.vencimientos||[]).slice().sort(function(a,b){
      return String(a.fecha).localeCompare(String(b.fecha));
    });
  }

  /* Panel general del cronograma */
  function pintarPanel(){
    var cont=document.getElementById('cron-panel');
    if(!cont) return;
    var obras=((V.estado().obras)||[]).filter(function(o){ return !o.archivada; });
    var filas=obras.map(function(o){
      var e=estadoObra(o);
      var lista=vencimientosOrdenados(o);
      var venc=lista.length ? lista.map(function(v){
        var d=aFecha(v.fecha);
        var n=d?diasHasta(d):0;
        return '<div class="cr-item '+claseDias(n)+'"><b>'+esc(v.tipo)+':</b> '+esc(v.nombre)+' | '+formatear(v.fecha)+' | '+textoDias(n)+'</div>';
      }).join('') : '<span class="cr-muted">Sin vencimientos registrados</span>';
      return '<tr>'+
        '<td><b>'+esc(o.name)+'</b><div class="cr-muted">'+esc(o.zone||'')+'</div></td>'+
        '<td>'+formatear(o.cronoInicio)+'</td>'+
        '<td>'+formatear(o.cronoEntrega)+'</td>'+
        '<td><span class="cr-est cr-'+e.clave+'">'+esc(e.texto)+'</span></td>'+
        '<td>'+venc+'</td>'+
      '</tr>';
    }).join('');
    cont.innerHTML=
      '<div class="ph"><div><h3>Cronograma y vencimientos</h3>'+
      '<p class="muted">Fechas de cada obra y permisos, seguros e inspecciones por vencer.</p></div></div>'+
      '<div class="tw"><table class="cr-tabla"><thead><tr>'+
      '<th>OBRA</th><th>INICIO</th><th>ENTREGA</th><th>ESTADO</th><th>VENCIMIENTOS</th>'+
      '</tr></thead><tbody>'+
      (filas || '<tr><td colspan="5" class="empty">Sin obras.</td></tr>')+
      '</tbody></table></div>';
  }

  /* Bloque del cronograma dentro de la sesion de obra */
  function pintarSesion(){
    var cont=document.getElementById('ses-cron');
    if(!cont) return;
    var id=V.obraSesion();
    var o=id ? V.estado().obras.find(function(x){ return x.id===id && !x.archivada; }) : null;
    if(!o){ cont.innerHTML=''; return; }
    var e=estadoObra(o);
    var lista=vencimientosOrdenados(o);
    var items=lista.length ? lista.map(function(v){
      var d=aFecha(v.fecha);
      var n=d?diasHasta(d):0;
      return '<div class="srow"><span class="cr-item '+claseDias(n)+'"><b>'+esc(v.tipo)+':</b> '+esc(v.nombre)+' | '+formatear(v.fecha)+' | '+textoDias(n)+'</span>'+
        '<button class="icon-s" data-del="vencimientos" data-id="'+esc(v.id)+'">Eliminar</button></div>';
    }).join('') : '<p class="empty-s">Sin vencimientos registrados.</p>';
    cont.innerHTML=
      '<div class="sh"><h4>Cronograma y vencimientos</h4><span class="cr-est cr-'+e.clave+'">'+esc(e.texto)+'</span></div>'+
      '<div class="cr-form">'+
        '<label>Inicio<input class="inp" type="date" id="cr-ini" value="'+esc(o.cronoInicio||'')+'"></label>'+
        '<label>Entrega<input class="inp" type="date" id="cr-fin" value="'+esc(o.cronoEntrega||'')+'"></label>'+
        '<button type="button" class="btn sm blue" data-cron="fechas">Guardar fechas</button>'+
      '</div>'+
      '<div class="cr-form">'+
        '<label>Tipo<select class="sel" id="cr-tipo">'+TIPOS.map(function(t){ return '<option>'+t+'</option>'; }).join('')+'</select></label>'+
        '<label>Nombre<input class="inp" id="cr-nombre" placeholder="Ej. Permiso de construcción"></label>'+
        '<label>Vence<input class="inp" type="date" id="cr-fecha"></label>'+
        '<button type="button" class="btn sm blue" data-cron="agregar">Agregar vencimiento</button>'+
      '</div>'+
      '<p class="cr-msg" id="cr-msg"></p>'+
      '<div>'+items+'</div>';
  }

  function mensaje(texto){
    var m=document.getElementById('cr-msg');
    if(m) m.textContent=texto;
  }

  document.addEventListener('click', function(e){
    var b=e.target.closest('[data-cron]');
    if(!b) return;
    var id=V.obraSesion();
    var o=id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
    if(!o) return;

    if(b.dataset.cron==='fechas'){
      var ini=document.getElementById('cr-ini').value;
      var fin=document.getElementById('cr-fin').value;
      if(ini && fin && aFecha(fin)<=aFecha(ini)){
        mensaje('La fecha de entrega debe ser posterior a la de inicio.');
        return;
      }
      o.cronoInicio=ini||'';
      o.cronoEntrega=fin||'';
      mensaje('Fechas guardadas.');
    } else if(b.dataset.cron==='agregar'){
      var nombre=document.getElementById('cr-nombre').value.trim();
      var fecha=document.getElementById('cr-fecha').value;
      if(!nombre || !fecha){
        mensaje('Escribe el nombre y la fecha de vencimiento.');
        return;
      }
      o.vencimientos=o.vencimientos||[];
      o.vencimientos.push({
        id:'v'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),
        tipo:document.getElementById('cr-tipo').value,
        nombre:nombre,
        fecha:fecha
      });
    } else {
      return;
    }
    V.guardar();
    V.refrescar();
  });

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintarPanel, pintarSesion]);
  pintarPanel();
  pintarSesion();
})();
