(function(){
  'use strict';

  var formulario=document.getElementById('f-obra');
  if(!formulario) return;

  var bloque=document.createElement('div');
  bloque.className='full bit-plantilla';
  bloque.innerHTML=
    '<label class="bit-campo">Buscar dirección<input class="inp" id="dir-texto" type="search" placeholder="Calle, número, sector, ciudad" autocomplete="off"></label>'+
    '<div class="bit-ubic"><button type="button" class="btn sm" id="dir-buscar">Buscar en el mapa</button>'+
    '<span class="cr-muted" id="dir-estado"></span></div>';
  var coords=formulario.elements.coords;
  if(coords && coords.closest('label')) formulario.insertBefore(bloque, coords.closest('label'));

  document.getElementById('dir-buscar').addEventListener('click', function(){
    var texto=document.getElementById('dir-texto').value.trim();
    var estado=document.getElementById('dir-estado');
    if(texto.length<4){ estado.textContent='Escriba una dirección más completa.'; return; }
    estado.textContent='Buscando...';
    var url='https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=do&q='+encodeURIComponent(texto);
    fetch(url,{headers:{'Accept':'application/json'}}).then(function(r){
      if(!r.ok) throw new Error('HTTP '+r.status);
      return r.json();
    }).then(function(lista){
      if(!lista.length){ estado.textContent='No se encontró la dirección.'; return; }
      var p=lista[0];
      coords.value=Number(p.lat).toFixed(5)+', '+Number(p.lon).toFixed(5);
      estado.textContent='Coordenadas cargadas: '+coords.value;
    }).catch(function(){
      estado.textContent='No se pudo consultar la dirección. Revise la conexión.';
    });
  });
})();
