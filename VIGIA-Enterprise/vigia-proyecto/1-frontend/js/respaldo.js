(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var VERSION='VIGIA respaldo completo 1';

  var ancla=document.querySelector('[data-set="borrar-fotos"]');
  if(ancla){
    var grupo=document.createElement('div');
    grupo.className='set-btns';
    grupo.innerHTML=
      '<button type="button" class="btn" data-resp="descargar">Descargar respaldo completo</button>'+
      '<label class="btn" style="cursor:pointer">Elegir respaldo completo<input type="file" id="resp-archivo" accept=".json,application/json" hidden></label>'+
      '<button type="button" class="btn" data-resp="restaurar">Restaurar respaldo completo</button>';
    ancla.parentNode.parentNode.insertBefore(grupo, ancla.parentNode.nextSibling);
  }

  function descargar(){
    var paquete={
      version:VERSION,
      exportado:new Date().toISOString(),
      estado:JSON.parse(JSON.stringify(V.estado()))
    };
    var blob=new Blob([JSON.stringify(paquete,null,2)],{type:'application/json'});
    var url=URL.createObjectURL(blob);
    var enlace=document.createElement('a');
    enlace.href=url;
    enlace.download='vigia-respaldo-completo-'+new Date().toISOString().slice(0,10)+'.json';
    document.body.appendChild(enlace);
    enlace.click();
    setTimeout(function(){ URL.revokeObjectURL(url); enlace.remove(); },1000);
    V.mostrarEstado('Respaldo completo descargado.');
  }

  function restaurar(texto){
    var paquete=null;
    try{ paquete=JSON.parse(texto); }catch(e){ V.mostrarEstado('El archivo no es un respaldo válido.'); return; }
    if(!paquete || paquete.version!==VERSION || !paquete.estado || !Array.isArray(paquete.estado.obras)){
      V.mostrarEstado('El archivo no es un respaldo completo de VIGIA.');
      return;
    }
    V.confirmar({
      titulo:'Restaurar respaldo completo',
      texto:'Todos los datos de este navegador se reemplazarán por los del respaldo ('+paquete.estado.obras.length+' obras). Descargue antes un respaldo del estado actual si lo necesita.',
      etiqueta:'Restaurar',
      onAceptar:function(){
        V.reemplazarEstado(paquete.estado);
        V.mostrarEstado('Respaldo completo restaurado.');
      }
    });
  }

  document.addEventListener('click', function(e){
    var b=e.target.closest('[data-resp]');
    if(!b) return;
    if(b.dataset.resp==='descargar'){ descargar(); return; }
    if(b.dataset.resp==='restaurar'){
      var archivo=document.getElementById('resp-archivo');
      if(!archivo || !archivo.files || !archivo.files[0]){ V.mostrarEstado('Elija primero un archivo de respaldo.'); return; }
      var lector=new FileReader();
      lector.onload=function(){ restaurar(lector.result); };
      lector.onerror=function(){ V.mostrarEstado('No se pudo leer el archivo.'); };
      lector.readAsText(archivo.files[0]);
    }
  });
})();
