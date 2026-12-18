(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  /* ---------- SHA-256 sin dependencias ---------- */
  var K=[
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  function rotr(x,n){ return (x>>>n)|(x<<(32-n)); }
  function sha256(texto){
    var bytes=unescape(encodeURIComponent(texto));
    var len=bytes.length, palabras=[], i;
    for(i=0;i<len;i++){
      palabras[i>>2]=(palabras[i>>2]|0)|(bytes.charCodeAt(i)<<(24-(i%4)*8));
    }
    palabras[len>>2]=(palabras[len>>2]|0)|(0x80<<(24-(len%4)*8));
    while(palabras.length%16!==14) palabras.push(0);
    var bits=len*8;
    palabras.push(Math.floor(bits/0x100000000)|0);
    palabras.push(bits|0);
    var H=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    for(var j=0;j<palabras.length;j+=16){
      var W=new Array(64), t;
      for(t=0;t<16;t++) W[t]=palabras[j+t]|0;
      for(t=16;t<64;t++){
        var s0=rotr(W[t-15],7)^rotr(W[t-15],18)^(W[t-15]>>>3);
        var s1=rotr(W[t-2],17)^rotr(W[t-2],19)^(W[t-2]>>>10);
        W[t]=(W[t-16]+s0+W[t-7]+s1)|0;
      }
      var a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for(t=0;t<64;t++){
        var S1=rotr(e,6)^rotr(e,11)^rotr(e,25);
        var ch=(e&f)^(~e&g);
        var t1=(h+S1+ch+K[t]+W[t])|0;
        var S0=rotr(a,2)^rotr(a,13)^rotr(a,22);
        var maj=(a&b)^(a&c)^(b&c);
        var t2=(S0+maj)|0;
        h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
      }
      H[0]=(H[0]+a)|0; H[1]=(H[1]+b)|0; H[2]=(H[2]+c)|0; H[3]=(H[3]+d)|0;
      H[4]=(H[4]+e)|0; H[5]=(H[5]+f)|0; H[6]=(H[6]+g)|0; H[7]=(H[7]+h)|0;
    }
    return H.map(function(x){ return ('00000000'+(x>>>0).toString(16)).slice(-8); }).join('');
  }

  /* ---------- firma encadenada de cada entrada nueva ---------- */
  var PENDIENTE=null;
  function ultimaFirmada(){
    var lista=V.entradas();
    for(var i=lista.length-1;i>=0;i--){ if(lista[i].hash) return lista[i]; }
    return null;
  }
  function firmar(entrada){
    var extra=PENDIENTE||{};
    PENDIENTE=null;
    var registro=Object.assign({}, entrada, extra);
    var anterior=ultimaFirmada();
    registro.hashAnterior=anterior ? anterior.hash : 'INICIO';
    registro.hash=sha256(JSON.stringify(registro));
    return registro;
  }
  function verificar(){
    var prev='INICIO', firmadas=0, problemas=[];
    V.entradas().forEach(function(e,i){
      if(!e.hash) return;
      firmadas++;
      var copia=Object.assign({}, e);
      delete copia.hash;
      if(copia.hashAnterior!==prev) problemas.push('Entrada '+(i+1)+': la cadena no coincide con la anterior.');
      else if(sha256(JSON.stringify(copia))!==e.hash) problemas.push('Entrada '+(i+1)+': el contenido fue alterado.');
      prev=e.hash;
    });
    var sinFirma=V.entradas().filter(function(e){ return !e.hash; }).length;
    return {firmadas:firmadas, sinFirma:sinFirma, problemas:problemas};
  }

  /* ---------- utilidades ---------- */
  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function fechaHora(iso){
    if(window.VIGIA_PREFS) return VIGIA_PREFS.fechaHora(iso);
    var d=new Date(iso);
    if(isNaN(d.getTime())) return '-';
    function p(n){ return ('0'+n).slice(-2); }
    return p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear()+' '+p(d.getHours())+':'+p(d.getMinutes());
  }
  function fechaCorta(iso){
    if(window.VIGIA_PREFS) return VIGIA_PREFS.fechaCorta(iso);
    var d=new Date(iso);
    if(isNaN(d.getTime())) return '';
    function p(n){ return ('0'+n).slice(-2); }
    return p(d.getDate())+'/'+p(d.getMonth()+1)+'/'+d.getFullYear();
  }
  function identificador(prefijo){
    return prefijo+Date.now().toString(36)+Math.random().toString(36).slice(2,7);
  }
  function entradaPorId(id){
    return V.entradas().find(function(x){ return x.id===id; });
  }
  function abrirVentana(id){
    var m=document.getElementById(id);
    if(!m) return;
    m.classList.add('open');
    document.body.classList.add('modal-open');
  }
  function cerrarVentana(id){
    var m=document.getElementById(id);
    if(m) m.classList.remove('open');
    if(!document.querySelector('.modal.open')) document.body.classList.remove('modal-open');
  }

  /* ---------- barra de herramientas de la bitacora ---------- */
  var tabla=document.getElementById('entradas');
  var panelTabla=tabla ? tabla.closest('.tw') : null;
  if(panelTabla){
    var barra=document.createElement('div');
    barra.className='bit-barra';
    barra.innerHTML=
      '<label class="bit-campo bit-busqueda">Filtrar entradas<input class="inp" id="bit-buscar" type="search" placeholder="Texto o responsable" autocomplete="off"></label>'+
      '<label class="bit-campo">Desde<input class="inp" id="bit-desde" type="date"></label>'+
      '<label class="bit-campo">Hasta<input class="inp" id="bit-hasta" type="date"></label>'+
      '<div class="bit-acciones"><button type="button" class="btn" id="bit-verificar">Verificar integridad</button>'+
      '<button type="button" class="btn" id="bit-csv">Exportar CSV</button></div>';
    panelTabla.parentNode.insertBefore(barra, panelTabla);
    var estado=document.createElement('p');
    estado.id='bit-estado';
    estado.className='bit-estado';
    estado.setAttribute('role','status');
    panelTabla.parentNode.insertBefore(estado, panelTabla);
  }

  /* ---------- ventana de seguimiento (aprobacion, resolucion, correccion, adjunto) ---------- */
  var ventana=document.createElement('div');
  ventana.className='modal';
  ventana.id='m-bit';
  ventana.setAttribute('role','dialog');
  ventana.setAttribute('aria-modal','true');
  ventana.innerHTML=
    '<div class="mbox" style="max-width:540px">'+
      '<div class="mhead"><div><h3>Registrar seguimiento</h3><p id="mb-ref"></p></div>'+
      '<button class="close" data-close>Cerrar</button></div>'+
      '<form id="f-bit" class="f">'+
        '<label>Tipo de registro<select class="sel" name="clase">'+
          '<option>Aprobación</option><option>Resolución</option><option>Corrección</option><option>Adjunto</option>'+
        '</select></label>'+
        '<label>Estado<select class="sel" name="estado"><option>Aprobado</option><option>Pendiente</option><option>Crítica</option></select></label>'+
        '<label class="full">Descripción<textarea class="inp" name="texto" rows="3" maxlength="1000" required></textarea></label>'+
        '<label class="full">Archivo adjunto (opcional, hasta 2 MB)<input class="inp" type="file" name="archivo" accept="image/*,application/pdf"></label>'+
        '<p class="err-form" id="fb-error" role="alert"></p>'+
        '<div class="fbtns"><button type="button" class="btn" data-close>Cancelar</button>'+
        '<button type="submit" class="btn blue">Guardar registro</button></div>'+
      '</form>'+
    '</div>';
  document.body.appendChild(ventana);
  var referencia=null;

  function abrirSeguimiento(id, clase){
    var original=entradaPorId(id);
    if(!original) return;
    referencia=id;
    var f=document.getElementById('f-bit');
    f.reset();
    f.elements.clase.value=clase||'Aprobación';
    document.getElementById('fb-error').textContent='';
    document.getElementById('mb-ref').textContent='Sobre el registro del '+fechaHora(original.fecha)+': '+original.act;
    abrirVentana('m-bit');
  }

  function guardarEntrada(entrada){
    V.entradas().push(window.VIGIA_BITACORA.firmar(entrada));
    V.guardarEntradas();
  }

  document.getElementById('f-bit').addEventListener('submit', function(e){
    e.preventDefault();
    var f=e.target;
    var error=document.getElementById('fb-error');
    var clase=f.elements.clase.value;
    var texto=f.elements.texto.value.trim();
    var archivo=f.elements.archivo.files[0] || null;
    if(!texto){ error.textContent='Escribe una descripción.'; return; }
    if(clase==='Adjunto' && !archivo){ error.textContent='Para un adjunto, selecciona el archivo.'; return; }
    if(archivo && archivo.size>2*1024*1024){ error.textContent='El archivo supera los 2 MB permitidos.'; return; }
    var original=entradaPorId(referencia);
    if(!original){ error.textContent='No se encontró el registro original.'; return; }

    var base={
      id:identificador('b'),
      fecha:new Date().toISOString(),
      tipo:original.tipo,
      clase:clase,
      act:texto,
      resp:V.responsable(),
      obra:original.obra,
      estado:f.elements.estado.value,
      refiere:original.id,
      adjunto:null
    };
    if(!archivo){ guardarEntrada(base); cerrarVentana('m-bit'); return; }
    var lector=new FileReader();
    lector.onload=function(){
      base.adjunto={nombre:archivo.name, tipo:archivo.type, datos:lector.result};
      guardarEntrada(base);
      cerrarVentana('m-bit');
    };
    lector.onerror=function(){ error.textContent='No se pudo leer el archivo.'; };
    lector.readAsDataURL(archivo);
  });

  /* ---------- formulario de entrada: plantillas y ubicacion ---------- */
  var formEntrada=document.getElementById('f-entrada');
  var PLANTILLAS={
    acta:{titulo:'Acta de inspección', tipo:'ACTA', texto:'Acta de inspección: lo revisado, el resultado y quienes firman.'},
    reunion:{titulo:'Reunión de obra', tipo:'ACTA', texto:'Reunión de obra: temas tratados, acuerdos y responsables.'},
    incidencia:{titulo:'Incidencia de seguridad', tipo:'OBSERVACIÓN', texto:'Incidencia de seguridad: qué ocurrió, personas afectadas y medidas tomadas.'}
  };
  if(formEntrada){
    var bloque=document.createElement('div');
    bloque.className='full bit-plantilla';
    bloque.innerHTML=
      '<label class="bit-campo">Plantilla<select class="sel" id="bit-plantilla">'+
        '<option value="">Sin plantilla</option>'+
        Object.keys(PLANTILLAS).map(function(k){ return '<option value="'+k+'">'+PLANTILLAS[k].titulo+'</option>'; }).join('')+
      '</select></label>'+
      '<div class="bit-ubic"><button type="button" class="btn sm" id="bit-ubic-btn">Registrar mi ubicación</button>'+
      '<span class="cr-muted" id="bit-ubic-txt"></span><input type="hidden" name="ubicacion" value=""></div>';
    formEntrada.insertBefore(bloque, formEntrada.firstChild);

    document.getElementById('bit-plantilla').addEventListener('change', function(){
      var p=PLANTILLAS[this.value];
      if(!p) return;
      formEntrada.elements.act.value=p.texto;
      formEntrada.elements.tipo.value=p.tipo;
    });
    document.getElementById('bit-ubic-btn').addEventListener('click', function(){
      var txt=document.getElementById('bit-ubic-txt');
      if(!V.ubicacionPermitida()){ txt.textContent='Active "Usar mi ubicación" en Ajustes, sección Mapa y ubicación.'; return; }
      if(!navigator.geolocation){ txt.textContent='Este navegador no permite obtener la ubicación.'; return; }
      txt.textContent='Obteniendo ubicación...';
      navigator.geolocation.getCurrentPosition(function(pos){
        var v=pos.coords.latitude.toFixed(5)+', '+pos.coords.longitude.toFixed(5);
        formEntrada.elements.ubicacion.value=v;
        txt.textContent='Ubicación registrada: '+v;
      }, function(){
        txt.textContent='No se pudo obtener la ubicación.';
      }, {enableHighAccuracy:!!V.ajustesAltaPrecision && V.ajustesAltaPrecision(), timeout:10000});
    });
    formEntrada.addEventListener('submit', function(){
      var plantilla=document.getElementById('bit-plantilla').value || null;
      var ubicacion=formEntrada.elements.ubicacion.value || null;
      PENDIENTE={plantilla:plantilla, ubicacion:ubicacion};
      document.getElementById('bit-plantilla').value='';
      formEntrada.elements.ubicacion.value='';
      document.getElementById('bit-ubic-txt').textContent='';
    }, true);
  }

  /* ---------- tabla de la bitacora ---------- */
  function filtradas(){
    var tipo=document.getElementById('f-tipo').value;
    var estado=document.getElementById('f-estado').value;
    var texto=document.getElementById('bit-buscar').value.trim().toLowerCase();
    var desde=document.getElementById('bit-desde').value;
    var hasta=document.getElementById('bit-hasta').value;
    return V.entradas().slice().sort(function(a,b){ return String(b.fecha).localeCompare(String(a.fecha)); })
      .filter(function(x){
        if(tipo!=='Todos' && x.tipo!==tipo) return false;
        if(estado!=='Todos' && x.estado!==estado) return false;
        if(texto && (x.act+' '+x.resp).toLowerCase().indexOf(texto)===-1) return false;
        var dia=String(x.fecha).slice(0,10);
        if(desde && dia<desde) return false;
        if(hasta && dia>hasta) return false;
        return true;
      });
  }
  var COLOR_ESTADO={'Aprobado':'#15803d','Pendiente':'#b45309','Crítica':'#b91c1c'};
  function pintarTabla(){
    var cuerpo=document.getElementById('entradas');
    var cabecera=document.querySelector('#entradas').closest('table').querySelector('thead');
    cabecera.innerHTML='<tr><th>FECHA</th><th>TIPO</th><th>ACTIVIDAD</th><th>RESPONSABLE</th><th>OBRA</th><th>FOTOS</th><th>ESTADO</th><th>ACCIONES</th></tr>';
    var lista=filtradas();
    cuerpo.innerHTML=lista.map(function(x){
      var obra=V.estado().obras.find(function(o){ return o.id===x.obra; });
      var color=COLOR_ESTADO[x.estado]||'#64748b';
      var ref=x.refiere ? entradaPorId(x.refiere) : null;
      var marca=(x.clase && x.clase!=='Registro') ? '<span class="bit-clase">'+esc(x.clase)+'</span> ' : '';
      var detalle=ref ? '<div class="cr-muted">Sobre el registro del '+fechaCorta(ref.fecha)+'</div>' : '';
      var adjunto=x.adjunto ? '<div><a href="'+esc(x.adjunto.datos)+'" download="'+esc(x.adjunto.nombre)+'">Ver adjunto: '+esc(x.adjunto.nombre)+'</a></div>' : '';
      var firma=x.hash ? ' title="Firma: '+esc(x.hash.slice(0,16))+'"' : '';
      return '<tr'+firma+'>'+
        '<td class="f">'+fechaHora(x.fecha)+'</td>'+
        '<td><span class="tipo">'+esc(x.tipo)+'</span></td>'+
        '<td class="bit-texto">'+marca+esc(x.act)+detalle+adjunto+'</td>'+
        '<td>'+esc(x.resp)+'</td>'+
        '<td>'+(obra?'<button class="link" data-act="fotos" data-id="'+esc(obra.id)+'">'+esc(obra.name)+'</button>':'General')+'</td>'+
        '<td>'+(obra?obra.fotos.length:0)+' fotos</td>'+
        '<td><span class="pill" style="background:'+color+'">'+esc(x.estado)+'</span></td>'+
        '<td class="bit-acc"><button class="btn sm" data-bit="seguimiento" data-id="'+esc(x.id)+'">Seguimiento</button> '+
        '<button class="btn sm" data-bit="adjuntar" data-id="'+esc(x.id)+'">Adjuntar</button></td>'+
      '</tr>';
    }).join('');
    document.getElementById('entradas-vacio').style.display=lista.length?'none':'block';
  }

  function exportarCsv(){
    var cab=['Fecha','Tipo','Clase','Actividad','Responsable','Obra','Estado','Sobre registro','Ubicacion','Firma'];
    var filas=filtradas().map(function(x){
      var obra=V.estado().obras.find(function(o){ return o.id===x.obra; });
      var ref=x.refiere ? entradaPorId(x.refiere) : null;
      return [fechaHora(x.fecha), x.tipo, x.clase||'Registro', x.act, x.resp, obra?obra.name:'General', x.estado,
        ref?fechaCorta(ref.fecha):'', x.ubicacion||'', x.hash||''];
    });
    var linea=function(campos){
      return campos.map(function(c){ return '"'+String(c==null?'':c).replace(/"/g,'""')+'"'; }).join(',');
    };
    var csv='\uFEFF'+[linea(cab)].concat(filas.map(linea)).join('\r\n');
    var blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
    var url=URL.createObjectURL(blob);
    var enlace=document.createElement('a');
    enlace.href=url;
    enlace.download='bitacora-'+new Date().toISOString().slice(0,10)+'.csv';
    document.body.appendChild(enlace);
    enlace.click();
    setTimeout(function(){ URL.revokeObjectURL(url); enlace.remove(); },1000);
  }

  function mostrarVerificacion(){
    var r=verificar();
    var texto;
    if(r.problemas.length){
      texto='Se encontraron '+r.problemas.length+' problema(s): '+r.problemas.join(' ');
    } else {
      texto='Bitácora íntegra: '+r.firmadas+' entradas firmadas sin cambios.';
    }
    if(r.sinFirma) texto+=' '+r.sinFirma+' entradas anteriores a la firma no tienen firma.';
    document.getElementById('bit-estado').textContent=texto;
  }

  document.addEventListener('click', function(e){
    var b=e.target.closest('[data-bit]');
    if(b){
      abrirSeguimiento(b.dataset.id, b.dataset.bit==='adjuntar' ? 'Adjunto' : 'Aprobación');
      return;
    }
    if(e.target.closest('#bit-verificar')){ mostrarVerificacion(); return; }
    if(e.target.closest('#bit-csv')){ exportarCsv(); }
  });
  ['bit-buscar','bit-desde','bit-hasta'].forEach(function(id){
    var el=document.getElementById(id);
    if(el) el.addEventListener('input', pintarTabla);
  });
  ['f-tipo','f-estado'].forEach(function(id){
    var el=document.getElementById(id);
    if(el) el.addEventListener('change', pintarTabla);
  });

  window.VIGIA_BITACORA={ firmar:firmar, verificar:verificar, sha256:sha256 };
  window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintarTabla]);
  pintarTabla();
})();
