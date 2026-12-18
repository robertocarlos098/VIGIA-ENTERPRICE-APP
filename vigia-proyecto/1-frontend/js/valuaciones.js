(function(){
  'use strict';
  var S=window.VIGIA_SECCION; if(!S) return;
  function ultimoAvance(o){
    var v=(o.valuaciones||[]);
    return v.length ? Number(v[v.length-1].avanceAprobado) : 0;
  }
  S.crear({
    id:'ses-valuaciones', titulo:'Valuaciones y cobros', boton:'Registrar valuación', clave:'valuaciones',
    vacio:'Sin valuaciones registradas. La primera valuación puede tener cualquier avance aprobado.',
    campos:[
      {nombre:'numero', etiqueta:'Número de valuación', requerido:true},
      {nombre:'periodo', etiqueta:'Periodo', requerido:true},
      {nombre:'montoContrato', etiqueta:'Monto del contrato', tipo:'number', min:0, paso:0.01, requerido:true},
      {nombre:'avanceAprobado', etiqueta:'Avance aprobado (%)', tipo:'number', min:0, max:100, paso:0.01, requerido:true},
      {nombre:'aprobadoPor', etiqueta:'Aprobado por', requerido:true}
    ],
    validar:function(v, o){
      if(!(v.montoContrato>0)) return 'El monto del contrato debe ser mayor que cero.';
      if(v.avanceAprobado<ultimoAvance(o)) return 'El avance aprobado no puede ser menor que el de la valuación anterior ('+ultimoAvance(o)+'%).';
      return null;
    },
    alta:function(v, o){
      var anterior=ultimoAvance(o);
      var monto=Math.round((v.avanceAprobado-anterior)/100*v.montoContrato*100)/100;
      return {id:S.identificador('va'), numero:v.numero, periodo:v.periodo, montoContrato:v.montoContrato,
        avanceAnterior:anterior, avanceAprobado:v.avanceAprobado, monto:monto, aprobadoPor:v.aprobadoPor, fecha:new Date().toISOString()};
    },
    resumen:function(o){
      var cobrado=(o.valuaciones||[]).reduce(function(s,r){ return s+Number(r.monto||0); },0);
      return 'Cobrado '+S.dinero(cobrado)+' en '+(o.valuaciones||[]).length+' valuaciones';
    },
    fila:function(r){
      return '<div><b>Valuación '+S.esc(r.numero)+'</b> - '+S.esc(r.periodo)+' - avance '+S.esc(r.avanceAnterior)+'% a '+S.esc(r.avanceAprobado)+'%</div>'+
        '<div>A cobrar en esta valuación: <b>'+S.dinero(r.monto)+'</b> - aprobó '+S.esc(r.aprobadoPor)+' ('+S.fecha(r.fecha)+')</div>';
    }
  });
})();
