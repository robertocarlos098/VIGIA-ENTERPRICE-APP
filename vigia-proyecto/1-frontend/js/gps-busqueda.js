(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var TIEMPO_ESPERA=8000;
  var panel=document.getElementById('gps-msg');
  if(!panel) return;

  var caja=document.createElement('div');
  caja.className='gps-buscar';
  caja.innerHTML=
    '<div class="ax-cierre">'+
      '<input class="inp" id="gb-texto" maxlength="120" placeholder="Calle, sector o lugar (ej. Av. Libertad, La Romana)" aria-label="Buscar calle o sector">'+
      '<button type="button" class="btn sm" id="gb-buscar">Buscar en el mapa</button>'+
    '</div>'+
    '<div id="gb-resultados" class="gb-resultados"></div>'+
    '<div id="gb-accion" class="ax-cierre" hidden>'+
      '<span id="gb-elegido" class="cr-muted"></span>'+
      '<button type="button" class="btn sm" id="gb-usar">Usar este lugar para la obra</button>'+
    '</div>';
  panel.parentNode.insertBefore(caja, panel);

  var elegido=null, marcador=null;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function sectorDe(datos){
    var d=datos.address||{};
    return d.neighbourhood||d.suburb||d.quarter||d.village||d.town||d.city_district||d.road||d.city||'';
  }
  function buscar(){
    var texto=document.getElementById('gb-texto').value.trim();
    var salida=document.getElementById('gb-resultados');
    if(texto.length<3){ V.avisar('Escriba al menos 3 letras.', false); return; }
    salida.innerHTML='<p class="cr-muted">Buscando...</p>';
    var c=new AbortController();
    var espera=setTimeout(function(){ c.abort(); }, TIEMPO_ESPERA);
    var url='https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=5&countrycodes=do&q='+encodeURIComponent(texto);
    fetch(url,{headers:{'Accept':'application/json'}, signal:c.signal}).then(function(r){
      clearTimeout(espera);
      if(!r.ok) throw new Error('HTTP '+r.status);
      return r.json();
    }).then(function(lista){
      if(!lista.length){ salida.innerHTML='<p class="cr-muted">No se encontró ese lugar. Pruebe con otro nombre.</p>'; return; }
      salida.innerHTML=lista.map(function(p, i){
        return '<button type="button" class="gb-item" data-gb="'+i+'"><b>'+esc(sectorDe(p)||p.name||'Lugar')+'</b><small>'+esc(p.display_name)+'</small></button>';
      }).join('');
      salida.resultados=lista;
    }).catch(function(){
      salida.innerHTML='<p class="cr-muted">No se pudo consultar el mapa. Revise la conexión.</p>';
    });
  }

  function mostrarEnMapa(p){
    var mapa=V.mapa && V.mapa();
    if(!mapa || !window.L) return;
    var ll=[Number(p.lat), Number(p.lon)];
    if(marcador) mapa.removeLayer(marcador);
    marcador=window.L.marker(ll).addTo(mapa).bindTooltip(esc(sectorDe(p)||p.name||'Lugar')).openTooltip();
    mapa.setView(ll, 15);
  }

  document.getElementById('gb-buscar').addEventListener('click', buscar);
  document.getElementById('gb-texto').addEventListener('keydown', function(e){
    if(e.key==='Enter'){ e.preventDefault(); buscar(); }
  });

  document.getElementById('gb-resultados').addEventListener('click', function(e){
    var b=e.target.closest('[data-gb]');
    if(!b) return;
    elegido=this.resultados[Number(b.dataset.gb)];
    mostrarEnMapa(elegido);
    document.getElementById('gb-elegido').textContent='Lugar: '+(sectorDe(elegido)||elegido.name||'')+' ('+Number(elegido.lat).toFixed(5)+', '+Number(elegido.lon).toFixed(5)+')';
    document.getElementById('gb-accion').hidden=false;
  });

  document.getElementById('gb-usar').addEventListener('click', function(){
    if(!elegido) return;
    var id=document.getElementById('ga-obra').value;
    var o=V.estado().obras.find(function(x){ return x.id===id && !x.archivada; });
    if(!o){ V.avisar('Seleccione primero la obra en el selector del GPS.', false); return; }
    o.coords=Number(elegido.lat).toFixed(5)+', '+Number(elegido.lon).toFixed(5);
    if(!o.zone) o.zone=sectorDe(elegido);
    V.guardarEntradas();
    V.avisar('"'+o.name+'" quedó ubicada en el mapa.');
    elegido=null;
    document.getElementById('gb-accion').hidden=true;
  });
})();
