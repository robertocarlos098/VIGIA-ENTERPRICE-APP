(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.Gantt) return;

  var panel=document.getElementById('cron-panel');
  if(!panel) return;
  var contenedor=document.createElement('div');
  contenedor.id='cron-gantt';
  contenedor.className='cron-gantt';
  panel.appendChild(contenedor);

  function pintar(){
    if(!document.getElementById('cron-gantt')) panel.appendChild(contenedor);
    var tareas=V.estado().obras.filter(function(o){
      return !o.archivada && o.cronoInicio && o.cronoEntrega && o.cronoEntrega>o.cronoInicio;
    }).map(function(o){
      return {id:o.id, name:o.name, start:o.cronoInicio, end:o.cronoEntrega, progress:Number(o.avance)||0};
    });
    contenedor.innerHTML='';
    if(!tareas.length){
      contenedor.innerHTML='<p class="empty-s">Para ver el diagrama, registre las fechas de inicio y entrega de cada obra.</p>';
      return;
    }
    new Gantt(contenedor, tareas, {view_mode:'Month', language:'es', bar_height:18, padding:12});
  }

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
  pintar();
})();
