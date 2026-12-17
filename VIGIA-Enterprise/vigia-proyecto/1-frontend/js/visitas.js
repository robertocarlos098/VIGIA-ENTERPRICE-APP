(function(){
  'use strict';
  var S=window.VIGIA_SECCION; if(!S) return;
  S.crear({
    id:'ses-visitas', titulo:'Visitas de supervisión', boton:'Registrar visita', clave:'visitas',
    vacio:'Sin visitas registradas en esta obra.',
    campos:[
      {nombre:'fecha', etiqueta:'Fecha de la visita', tipo:'date', requerido:true},
      {nombre:'visitante', etiqueta:'Nombre del visitante', requerido:true},
      {nombre:'entidad', etiqueta:'Entidad', tipo:'select', opciones:['Supervisor','Fiscalizador','Cliente','Otro']},
      {nombre:'observaciones', etiqueta:'Observaciones', tipo:'textarea', requerido:true, completo:true}
    ],
    validar:function(v){ return v.observaciones.length>=5 ? null : 'Escriba las observaciones (mínimo 5 caracteres).'; },
    alta:function(v){
      return {id:S.identificador('vi'), fecha:v.fecha, visitante:v.visitante, entidad:v.entidad,
        observaciones:v.observaciones, respuesta:'', fechaRespuesta:null};
    },
    acciones:{
      responder:function(o, r, texto){
        if(texto.length<5) return 'Escriba la respuesta a las observaciones.';
        r.respuesta=texto; r.fechaRespuesta=new Date().toISOString();
        return null;
      }
    },
    resumen:function(o){
      var abiertas=(o.visitas||[]).filter(function(r){ return !r.respuesta; }).length;
      return abiertas+' observaciones sin respuesta';
    },
    fila:function(r){
      var pendiente=!r.respuesta;
      return '<div><b>'+S.esc(r.entidad)+'</b> - '+S.esc(r.visitante)+' - '+S.fecha(r.fecha)+'</div>'+
        '<div>'+S.esc(r.observaciones)+'</div>'+
        (pendiente ?
          '<div class="ax-cierre"><input class="inp" data-campo-fila maxlength="400" placeholder="Respuesta de la obra">'+
          '<button type="button" class="btn sm" data-accion="responder" data-id="'+S.esc(r.id)+'">Responder</button></div>' :
          '<div class="cr-muted">Respuesta el '+S.fecha(r.fechaRespuesta)+': '+S.esc(r.respuesta)+'</div>');
    }
  });
})();
