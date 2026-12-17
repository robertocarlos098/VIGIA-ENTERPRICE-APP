(function(){
  'use strict';

  /* Cliente de la API del backend. No contiene claves: el token de sesion, cuando exista,
     se recibe del servidor y se guarda solo en sessionStorage. */
  var TOKEN_CLAVE='vigia-sesion';

  function direccion(){
    var v=window.VIGIA_CONFIG && window.VIGIA_CONFIG.apiUrl;
    return (v||'').replace(/\/+$/,'');
  }
  function cabeceras(){
    var h={'Accept':'application/json'};
    try{
      var token=sessionStorage.getItem(TOKEN_CLAVE);
      if(token) h['Authorization']='Bearer '+token;
    }catch(e){ /* sin sessionStorage: la peticion sale sin token */ }
    return h;
  }
  function pedir(metodo, ruta, cuerpo){
    var opciones={method:metodo, headers:cabeceras()};
    if(cuerpo!==undefined){
      opciones.headers['Content-Type']='application/json';
      opciones.body=JSON.stringify(cuerpo);
    }
    return fetch(direccion()+ruta, opciones).then(function(r){
      return r.json().catch(function(){ return {}; }).then(function(datos){
        return {ok:r.ok, status:r.status, datos:datos};
      });
    });
  }

  window.VIGIA_API={
    salud:function(){ return pedir('GET','/api/salud'); },
    leerEstado:function(){ return pedir('GET','/api/estado'); },
    guardarEstado:function(estado){ return pedir('PUT','/api/estado', estado); },
    registrarAccion:function(texto){ return pedir('POST','/api/accion', {accion:texto}); },
    guardarToken:function(token){
      try{ sessionStorage.setItem(TOKEN_CLAVE, token); }catch(e){ /* sin sessionStorage */ }
    },
    cerrarSesion:function(){
      try{ sessionStorage.removeItem(TOKEN_CLAVE); }catch(e){ /* sin sessionStorage */ }
    }
  };
})();
