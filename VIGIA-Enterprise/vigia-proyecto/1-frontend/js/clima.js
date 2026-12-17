(function(){
  'use strict';
  var S=window.VIGIA_SECCION; if(!S) return;
  S.crear({
    id:'ses-clima', titulo:'Clima y días perdidos', boton:'Registrar clima', clave:'clima',
    vacio:'Sin registros de clima en esta obra.',
    campos:[
      {nombre:'fecha', etiqueta:'Fecha', tipo:'date', requerido:true},
      {nombre:'condicion', etiqueta:'Condición', tipo:'select', opciones:['Lluvia','Viento fuerte','Calor extremo','Otro']},
      {nombre:'horas', etiqueta:'Horas perdidas', tipo:'number', min:0, max:24, paso:0.5, requerido:true},
      {nombre:'nota', etiqueta:'Nota', completo:true}
    ],
    validar:function(v){
      if(v.horas===null || isNaN(v.horas) || v.horas<0 || v.horas>24) return 'Indique entre 0 y 24 horas perdidas.';
      return null;
    },
    alta:function(v){
      return {id:S.identificador('cl'), fecha:v.fecha, condicion:v.condicion, horas:v.horas, nota:v.nota||''};
    },
    resumen:function(o){
      var registros=o.clima||[];
      var horas=registros.reduce(function(s,r){ return s+Number(r.horas||0); },0);
      var dias=new Set(registros.filter(function(r){ return Number(r.horas)>=4; }).map(function(r){ return r.fecha; })).size;
      return horas+' horas perdidas, '+dias+' días con más de 4 horas';
    },
    fila:function(r){
      return '<div><b>'+S.esc(r.condicion)+'</b> - '+S.fecha(r.fecha)+' - '+S.esc(r.horas)+' horas perdidas</div>'+
        (r.nota?'<div class="cr-muted">'+S.esc(r.nota)+'</div>':'');
    }
  });
})();
