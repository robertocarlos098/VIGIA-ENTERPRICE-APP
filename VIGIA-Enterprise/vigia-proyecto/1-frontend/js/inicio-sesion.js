(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var TOKEN='vigia-sesion';
  var USUARIO_GUARDADO='vigia-recordar-usuario';
  var USUARIO_SESION='vigia-usuario';
  var TIEMPO_ESPERA=6000;
  var REVISION_MS=5*60*1000;

  var pantalla=document.getElementById('inicio-sesion');
  var cargando=document.getElementById('inicio-cargando');
  var formLogin=document.getElementById('inicio-form');
  var formPrimer=document.getElementById('primer-form');
  var info=document.getElementById('inicio-info');
  var cajaSesion=document.getElementById('sesion-texto');
  var salir=document.getElementById('sesion-salir');

  /* Abierto desde el archivo, la app busca el servidor en su propia maquina (puerto 3000). En un servidor, la misma direccion. */
  function base(){
    var configurada=(window.VIGIA_CONFIG && window.VIGIA_CONFIG.apiUrl) || '';
    if(!configurada && window.location.protocol==='file:') configurada='http://localhost:3000';
    return configurada.replace(/\/+$/,'');
  }
  function pedir(metodo, ruta, cuerpo, token){
    var c=new AbortController();
    var espera=setTimeout(function(){ c.abort(); }, TIEMPO_ESPERA);
    var opciones={method:metodo, headers:{'Accept':'application/json'}, signal:c.signal};
    if(cuerpo!==undefined){ opciones.headers['Content-Type']='application/json'; opciones.body=JSON.stringify(cuerpo); }
    if(token) opciones.headers['Authorization']='Bearer '+token;
    return fetch(base()+ruta, opciones).then(function(r){
      clearTimeout(espera);
      return r.json().catch(function(){ return {}; }).then(function(datos){ return {ok:r.ok, status:r.status, datos:datos}; });
    }, function(error){
      clearTimeout(espera);
      throw error;
    });
  }
  function token(){
    try{ return sessionStorage.getItem(TOKEN); }catch(e){ return null; }
  }
  function guardarSesion(datos){
    try{
      sessionStorage.setItem(TOKEN, datos.token);
      sessionStorage.setItem(USUARIO_SESION, JSON.stringify({usuario:datos.usuario, nombre:datos.nombre, rol:datos.rol}));
    }catch(e){ /* sin sessionStorage la sesion dura solo esta pagina */ }
  }
  function borrarSesion(){
    try{ sessionStorage.removeItem(TOKEN); sessionStorage.removeItem(USUARIO_SESION); }catch(e){ /* sin sessionStorage */ }
  }
  function mostrar(que){
    pantalla.hidden=false;
    cargando.hidden = que!=='cargando';
    formLogin.hidden = que!=='login';
    formPrimer.hidden = que!=='primer';
    document.getElementById('inicio-reintentar').hidden = que!=='sinServidor';
    document.body.classList.add('sin-sesion');
    if(que==='login'){
      document.getElementById('inicio-error').textContent='';
      var recordado=null;
      try{ recordado=localStorage.getItem(USUARIO_GUARDADO); }catch(e){ recordado=null; }
      if(recordado){
        formLogin.elements.usuario.value=recordado;
        document.getElementById('inicio-recordar').checked=true;
      }
      formLogin.elements.clave.focus();
    }
  }
  function entrar(datos){
    pantalla.hidden=true;
    document.body.classList.remove('sin-sesion');
    cajaSesion.hidden=false;
    cajaSesion.textContent=(datos.nombre||datos.usuario)+' ('+(datos.rol||'')+')';
    salir.hidden=false;
    formLogin.elements.clave.value='';
    formPrimer.elements.clave.value='';
    formPrimer.elements.confirmar.value='';
  }
  function sinServidor(){
    mostrar('sinServidor');
    document.getElementById('inicio-info').textContent='No hay conexión con el servidor de VIGIA. Inicie el servidor e inténtelo de nuevo.';
  }

  function arrancar(){
    mostrar('cargando');
    pedir('GET','/api/sesion/estado').then(function(r){
      if(!r.ok) throw new Error('servidor no disponible');
      if(!r.datos.hayUsuarios){ mostrar('primer'); return; }
      var t=token();
      if(!t){ mostrar('login'); return; }
      return pedir('GET','/api/sesion',undefined,t).then(function(s){
        if(s.ok){ entrar(s.datos); }
        else { borrarSesion(); mostrar('login'); }
      });
    }).catch(function(){
      sinServidor();
    });
  }

  document.getElementById('inicio-reintentar').addEventListener('click', function(){
    document.getElementById('inicio-info').textContent='';
    arrancar();
  });

  formLogin.addEventListener('submit', function(e){
    e.preventDefault();
    var error=document.getElementById('inicio-error');
    var usuario=formLogin.elements.usuario.value.trim();
    var clave=formLogin.elements.clave.value;
    error.textContent='Entrando...';
    pedir('POST','/api/sesion',{usuario:usuario, clave:clave}).then(function(r){
      if(!r.ok){ error.textContent=r.datos.error || 'No se pudo iniciar sesión.'; return; }
      guardarSesion(r.datos);
      try{
        if(document.getElementById('inicio-recordar').checked) localStorage.setItem(USUARIO_GUARDADO, usuario);
        else localStorage.removeItem(USUARIO_GUARDADO);
      }catch(e2){ /* sin localStorage */ }
      entrar(r.datos);
    }).catch(function(){
      error.textContent='No hay conexión con el servidor.';
    });
  });

  formPrimer.addEventListener('submit', function(e){
    e.preventDefault();
    var error=document.getElementById('primer-error');
    var f=formPrimer.elements;
    if(f.clave.value!==f.confirmar.value){ error.textContent='Las contraseñas no coinciden.'; return; }
    error.textContent='Creando la cuenta...';
    pedir('POST','/api/sesion/primer-admin',{usuario:f.usuario.value.trim(), nombre:f.nombre.value.trim(), clave:f.clave.value}).then(function(r){
      if(!r.ok){ error.textContent=r.datos.error || 'No se pudo crear la cuenta.'; return; }
      guardarSesion(r.datos);
      entrar(r.datos);
    }).catch(function(){
      error.textContent='No hay conexión con el servidor.';
    });
  });

  document.getElementById('inicio-registrar').addEventListener('click', function(){
    info.textContent='Solicite a su administrador que cree su usuario.';
  });
  document.getElementById('inicio-olvide').addEventListener('click', function(){
    info.textContent='Pida a su administrador que restablezca su contraseña.';
  });

  salir.addEventListener('click', function(){
    var t=token();
    var cerrar=t ? pedir('POST','/api/sesion/salir',{},t) : Promise.resolve();
    cerrar.catch(function(){ /* aunque falle la red, se cierra la sesion local */ }).then(function(){
      borrarSesion();
      cajaSesion.hidden=true; salir.hidden=true;
      arrancar();
    });
  });

  /* Si la sesion caduca, se vuelve a pedir el inicio de sesion. */
  setInterval(function(){
    var t=token();
    if(!t || pantalla.hidden===false) return;
    pedir('GET','/api/sesion',undefined,t).then(function(r){
      if(!r.ok){ borrarSesion(); cajaSesion.hidden=true; salir.hidden=true; arrancar(); }
    }).catch(function(){ /* sin red: se reintenta en la siguiente revision */ });
  }, REVISION_MS);

  arrancar();
})();
