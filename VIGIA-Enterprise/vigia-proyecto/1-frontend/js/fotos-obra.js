(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var MAX_ORIGEN=15*1024*1024;
  var LADO_MAX=1280;

  function identificador(){ return 'f'+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }

  /* Reduce la imagen para guardarla en el navegador, manteniendo su aspecto. */
  function comprimir(archivo){
    return new Promise(function(resolver, rechazar){
      var url=URL.createObjectURL(archivo);
      var imagen=new Image();
      imagen.onload=function(){
        var k=Math.min(1, LADO_MAX/Math.max(imagen.width, imagen.height));
        var lienzo=document.createElement('canvas');
        lienzo.width=Math.round(imagen.width*k);
        lienzo.height=Math.round(imagen.height*k);
        lienzo.getContext('2d').drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
        URL.revokeObjectURL(url);
        resolver(lienzo.toDataURL('image/jpeg', 0.82));
      };
      imagen.onerror=function(){ URL.revokeObjectURL(url); rechazar(new Error('No se pudo leer la imagen')); };
      imagen.src=url;
    });
  }

  var formObra=document.getElementById('f-obra');
  if(!formObra) return;

  var bloque=document.createElement('div');
  bloque.className='full ax-personal';
  bloque.innerHTML='<label>Foto de la obra (opcional, JPG o PNG, hasta 15 MB)<input class="inp" type="file" name="fotoObra" accept="image/jpeg,image/png"></label>';
  var botones=formObra.querySelector('.fbtns');
  if(botones) formObra.insertBefore(bloque, botones); else formObra.appendChild(bloque);

  formObra.addEventListener('submit', function(){
    var archivo=formObra.elements.fotoObra.files[0];
    if(!archivo) return;
    var codigo=formObra.elements.code.value.trim();
    if(archivo.size>MAX_ORIGEN){ V.avisar('La foto supera 15 MB.', false); return; }
    if(archivo.type!=='image/jpeg' && archivo.type!=='image/png'){ V.avisar('La foto debe ser JPG o PNG.', false); return; }
    comprimir(archivo).then(function(src){
      setTimeout(function(){
        var o=V.estado().obras.filter(function(x){ return x.code===codigo && !x.archivada; }).pop();
        if(!o){ V.avisar('No se encontró la obra para guardar la foto.', false); return; }
        o.fotos=(o.fotos||[]).concat([{id:identificador(), src:src, name:archivo.name, fecha:new Date().toISOString(), gps:false}]);
        V.guardarEntradas();
        V.avisar('Foto guardada en la obra.', false);
      }, 0);
    }).catch(function(){ V.avisar('No se pudo guardar la foto.', false); });
  });

  window.VIGIA_FOTOS={ comprimir:comprimir };
})();
