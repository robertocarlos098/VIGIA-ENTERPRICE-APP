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
  function hoyIso(){
    var d=new Date();
    function p(n){ return ('0'+n).slice(-2); }
    return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
  }
  function minutos(hora){
    var p=String(hora||'').split(':');
    if(p.length!==2) return NaN;
    return Number(p[0])*60+Number(p[1]);
  }
  function identificador(){ return 'a'+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }

  /* ---------- seccion dentro de la sesion de la obra ---------- */
  var ancla=document.getElementById('ses-incidencias') || document.getElementById('ses-historial') || document.getElementById('ses-cron');
  var bloque=document.createElement('div');
  bloque.className='sec';
  bloque.id='ses-asistencia';
  bloque.innerHTML=
    '<div class="sh"><h4>Asistencia del personal</h4><span class="cr-muted" id="asi-total"></span></div>'+
    '<form id="asi-form" class="ax-form">'+
      '<label>Fecha<input class="inp" type="date" name="fecha" required></label>'+
      '<label>Nombre<input class="inp" name="persona" maxlength="120" required></label>'+
      '<label>Cuadrilla<input class="inp" name="cuadrilla" maxlength="80" placeholder="Opcional"></label>'+
      '<label>Entrada<input class="inp" type="time" name="entrada" required></label>'+
      '<label>Salida<input class="inp" type="time" name="salida" required></label>'+
      '<p class="err-form full" id="asi-error" role="alert"></p>'+
      '<div class="fbtns full">'+
        '<button type="submit" class="btn blue">Registrar asistencia</button>'+
        '<button type="button" class="btn" id="asi-exportar">Exportar asistencia (Excel)</button>'+
      '</div>'+
    '</form>'+
    '<div id="asi-lista" class="ax-lista"></div>';
  if(ancla) ancla.parentNode.insertBefore(bloque, ancla);

  function registrosDe(o, fecha){
    return (o.asistencia||[]).filter(function(r){ return r.fecha===fecha; });
  }

  function pintar(){
    var o=obraActual();
    var cont=document.getElementById('asi-lista');
    if(!cont) return;
    var form=document.getElementById('asi-form');
    if(!o){ cont.innerHTML=''; return; }
    var fecha=form.elements.fecha.value || hoyIso();
    if(!form.elements.fecha.value) form.elements.fecha.value=fecha;
    var lista=registrosDe(o, fecha);
    var horas=lista.reduce(function(s,r){ return s+Number(r.horas||0); },0);
    document.getElementById('asi-total').textContent=lista.length+' personas, '+horas.toFixed(2)+' h';
    cont.innerHTML=lista.length ? '<table class="ax-tabla"><thead><tr><th>Nombre</th><th>Cuadrilla</th><th>Entrada</th><th>Salida</th><th>Horas</th><th></th></tr></thead><tbody>'+
      lista.map(function(r){
        return '<tr><td>'+esc(r.persona)+'</td><td>'+esc(r.cuadrilla||'-')+'</td><td>'+esc(r.entrada)+'</td><td>'+esc(r.salida)+'</td><td>'+Number(r.horas).toFixed(2)+'</td>'+
          '<td><button type="button" class="btn sm" data-asi-quitar="'+esc(r.id)+'">Quitar</button></td></tr>';
      }).join('')+'</tbody></table>' : '<p class="empty-s">Sin asistencia registrada para esta fecha.</p>';
  }

  document.getElementById('asi-form').addEventListener('submit', function(e){
    e.preventDefault();
    var o=obraActual();
    var f=e.target;
    var err=document.getElementById('asi-error');
    if(!o){ err.textContent='Abra primero una obra.'; return; }
    var persona=f.elements.persona.value.trim();
    var fecha=f.elements.fecha.value;
    var ini=minutos(f.elements.entrada.value);
    var fin=minutos(f.elements.salida.value);
    if(!persona){ err.textContent='Escriba el nombre de la persona.'; return; }
    if(isNaN(ini) || isNaN(fin)){ err.textContent='Indique la hora de entrada y de salida.'; return; }
    if(fin<=ini){ err.textContent='La salida debe ser posterior a la entrada.'; return; }
    var repetido=registrosDe(o, fecha).some(function(r){ return r.persona.toLowerCase()===persona.toLowerCase(); });
    if(repetido){ err.textContent='Esta persona ya tiene asistencia registrada en esa fecha.'; return; }
    err.textContent='';
    o.asistencia=(o.asistencia||[]).concat([{
      id:identificador(),
      fecha:fecha,
      persona:persona,
      cuadrilla:f.elements.cuadrilla.value.trim(),
      entrada:f.elements.entrada.value,
      salida:f.elements.salida.value,
      horas:Math.round(((fin-ini)/60)*100)/100
    }]);
    f.elements.persona.value='';
    f.elements.cuadrilla.value='';
    f.elements.entrada.value='';
    f.elements.salida.value='';
    V.guardarEntradas();
    pintar();
  });

  document.getElementById('asi-form').addEventListener('change', function(e){
    if(e.target.name==='fecha') pintar();
  });

  document.getElementById('asi-lista').addEventListener('click', function(e){
    var b=e.target.closest('[data-asi-quitar]');
    if(!b) return;
    var o=obraActual();
    if(!o) return;
    V.confirmar({
      titulo:'Quitar asistencia',
      texto:'Se quitará el registro de asistencia de esta persona para esa fecha.',
      etiqueta:'Quitar',
      onAceptar:function(){
        o.asistencia=(o.asistencia||[]).filter(function(r){ return r.id!==b.dataset.asiQuitar; });
        V.guardarEntradas();
        pintar();
      }
    });
  });

  document.getElementById('asi-exportar').addEventListener('click', function(){
    if(!window.XLSX){ V.mostrarEstado('La exportación a Excel no está disponible.'); return; }
    var filas=[];
    V.estado().obras.forEach(function(o){
      (o.asistencia||[]).forEach(function(r){
        filas.push({Obra:o.name, Fecha:r.fecha, Nombre:r.persona, Cuadrilla:r.cuadrilla||'', Entrada:r.entrada, Salida:r.salida, Horas:r.horas});
      });
    });
    var libro=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas.length?filas:[{'Sin datos':''}]), 'Asistencia');
    XLSX.writeFile(libro, 'asistencia-'+hoyIso()+'.xlsx');
  });

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
