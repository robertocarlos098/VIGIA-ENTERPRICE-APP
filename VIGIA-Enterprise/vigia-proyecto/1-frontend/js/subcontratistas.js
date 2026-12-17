(function(){
  'use strict';
  var S=window.VIGIA_SECCION; if(!S) return;
  S.crear({
    id:'ses-subcontratistas', titulo:'Subcontratistas', boton:'Registrar subcontratista', clave:'subcontratistas',
    vacio:'Sin subcontratistas registrados en esta obra.',
    campos:[
      {nombre:'nombre', etiqueta:'Nombre o empresa', requerido:true},
      {nombre:'alcance', etiqueta:'Alcance del trabajo', requerido:true},
      {nombre:'contrato', etiqueta:'Monto del contrato', tipo:'number', min:0, paso:0.01, requerido:true}
    ],
    validar:function(v){ return v.contrato>0 ? null : 'El monto del contrato debe ser mayor que cero.'; },
    alta:function(v){
      return {id:S.identificador('sc'), nombre:v.nombre, alcance:v.alcance, contrato:v.contrato, pagos:[]};
    },
    acciones:{
      pagar:function(o, r, texto){
        var monto=Number(texto);
        if(texto==='' || !(monto>0)) return 'Indique el monto del pago.';
        var pagado=(r.pagos||[]).reduce(function(s,p){ return s+Number(p.monto); },0);
        if(pagado+monto>r.contrato) return 'El pago supera el saldo del contrato.';
        r.pagos=(r.pagos||[]).concat([{fecha:new Date().toISOString(), monto:monto}]);
        return null;
      }
    },
    resumen:function(o){
      var total=(o.subcontratistas||[]).reduce(function(s,r){ return s+Number(r.contrato||0); },0);
      return 'Contratos por '+S.dinero(total);
    },
    fila:function(r){
      var pagado=(r.pagos||[]).reduce(function(s,p){ return s+Number(p.monto); },0);
      var saldo=r.contrato-pagado;
      return '<div><b>'+S.esc(r.nombre)+'</b> - '+S.esc(r.alcance)+'</div>'+
        '<div>Contrato '+S.dinero(r.contrato)+' - pagado '+S.dinero(pagado)+' - saldo '+S.dinero(saldo)+'</div>'+
        '<div class="ax-cierre"><input class="inp" type="number" min="0" step="0.01" data-campo-fila placeholder="Monto del pago">'+
        '<button type="button" class="btn sm" data-accion="pagar" data-id="'+S.esc(r.id)+'">Registrar pago</button></div>';
    }
  });
})();
