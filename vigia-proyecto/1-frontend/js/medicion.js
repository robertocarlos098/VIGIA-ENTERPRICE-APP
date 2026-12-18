(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.VIGIA_TURF) return;

  function formato(n){
    if(window.VIGIA_PREFS) return VIGIA_PREFS.area(n);
    return n>=10000 ? (n/10000).toFixed(2)+' ha' : Math.round(n).toLocaleString('es-DO')+' m2';
  }

  function pintar(){
    var cont=document.getElementById('ses-ubic');
    var id=V.obraSesion();
    if(!cont || !id) return;
    var o=V.estado().obras.find(function(x){ return x.id===id; });
    if(!o || !o.area || o.area.length<3) return;
    var linea=document.createElement('div');
    linea.className='srow';
    linea.id='ses-medicion';
    linea.innerHTML='<span>Superficie: <b>'+formato(window.VIGIA_TURF.superficieM2(o.area))+'</b></span>'+
      '<span class="mono-s">Perímetro: '+(window.VIGIA_PREFS ? VIGIA_PREFS.longitud(window.VIGIA_TURF.perimetroM(o.area)) : Math.round(window.VIGIA_TURF.perimetroM(o.area)).toLocaleString('es-DO')+' m')+'</span>';
    var previo=document.getElementById('ses-medicion');
    if(previo) previo.remove();
    cont.appendChild(linea);
  }

  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
})();
