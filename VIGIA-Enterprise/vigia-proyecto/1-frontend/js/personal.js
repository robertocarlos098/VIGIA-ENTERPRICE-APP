(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function hoyIso(){
    var d=new Date();
    function p(n){ return ('0'+n).slice(-2); }
    return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate());
  }
  function obraActual(){
    var id=V.obraSesion();
    return id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
  }

  /* ---------- campos en el formulario de obra ---------- */
  var formObra=document.getElementById('f-obra');
  if(formObra){
    var bloque=document.createElement('div');
    bloque.className='full ax-personal';
    bloque.innerHTML=
      '<label>Personas previstas en la obra<input class="inp" type="number" name="personasPrevistas" min="0" max="9999" step="1" value=""></label>'+
      '<label class="full">Nota sobre el personal<textarea class="inp" name="notaPersonal" rows="2" maxlength="300" placeholder="Turnos, cuadrillas, observaciones"></textarea></label>';
    var botones=formObra.querySelector('.fbtns');
    if(botones) formObra.insertBefore(bloque, botones); else formObra.appendChild(bloque);

    /* Al editar, se cargan los valores guardados de la obra. */
    document.addEventListener('click', function(e){
      var b=e.target.closest('[data-act="edit-obra"]');
      if(!b) return;
      var tarjeta=b.closest('[data-card]');
      if(!tarjeta) return;
      setTimeout(function(){
        var o=V.estado().obras.find(function(x){ return x.id===tarjeta.dataset.card; });
        if(!o) return;
        formObra.elements.personasPrevistas.value=o.personasPrevistas!=null ? o.personasPrevistas : '';
        formObra.elements.notaPersonal.value=o.notaPersonal||'';
      }, 0);
    });

    /* Tras guardar la obra (si el formulario se cerro), se guardan los campos de personal. */
    formObra.addEventListener('submit', function(){
      setTimeout(function(){
        var ventana=document.getElementById('m-obra');
        if(ventana && ventana.classList.contains('open')) return;
        var codigo=formObra.elements.code.value.trim();
        var o=V.estado().obras.filter(function(x){ return x.code===codigo && !x.archivada; }).pop();
        if(!o) return;
        var previstas=formObra.elements.personasPrevistas.value;
        o.personasPrevistas = previstas==='' ? null : Math.max(0, Math.round(Number(previstas)));
        o.notaPersonal = formObra.elements.notaPersonal.value.trim();
        V.guardarEntradas();
      }, 0);
    });
  }

  /* ---------- resumen de personal dentro de la sesion de la obra ---------- */
  var ancla=document.getElementById('ses-asistencia');
  var seccion=document.createElement('div');
  seccion.className='sec';
  seccion.id='ses-personal';
  seccion.innerHTML='<div class="sh"><h4>Personal de la obra</h4></div><div id="per-resumen" class="ax-lista"></div>';
  if(ancla) ancla.parentNode.insertBefore(seccion, ancla);

  function pintar(){
    var o=obraActual();
    var cont=document.getElementById('per-resumen');
    if(!cont) return;
    if(!o){ cont.innerHTML=''; return; }
    var previstas=o.personasPrevistas;
    var hoy=hoyIso();
    var presentes=(o.asistencia||[]).filter(function(r){ return r.fecha===hoy; }).length;
    var cobertura = (previstas>0) ? Math.round(presentes/previstas*100)+'%' : 'sin dato previsto';
    cont.innerHTML=
      '<div class="ax-fila"><div>Personas previstas: <b>'+(previstas==null?'Sin definir':esc(previstas))+'</b></div>'+
      '<div>Presentes hoy: <b>'+presentes+'</b> ('+cobertura+')</div>'+
      (o.notaPersonal ? '<div class="cr-muted">Nota: '+esc(o.notaPersonal)+'</div>' : '')+
      '</div>';
  }

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
