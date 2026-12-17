(function(){
  'use strict';
  var S=window.VIGIA_SECCION; if(!S) return;
  S.crear({
    id:'ses-planos', titulo:'Planos y revisión vigente', boton:'Registrar plano', clave:'planos',
    vacio:'Sin planos registrados. Registre el plano con su revisión vigente.',
    campos:[
      {nombre:'nombre', etiqueta:'Nombre del plano', requerido:true},
      {nombre:'disciplina', etiqueta:'Disciplina', tipo:'select', opciones:['Arquitectura','Estructura','Eléctrico','Sanitario','Otro']},
      {nombre:'revision', etiqueta:'Revisión', requerido:true},
      {nombre:'fecha', etiqueta:'Fecha de la revisión', tipo:'date', requerido:true},
      {nombre:'ubicacion', etiqueta:'Ubicación del archivo', completo:true}
    ],
    validar:function(v){ return v.nombre ? null : 'Escriba el nombre del plano.'; },
    alta:function(v, o){
      (o.planos||[]).forEach(function(p){ if(p.nombre.toLowerCase()===v.nombre.toLowerCase()) p.vigente=false; });
      return {id:S.identificador('pl'), nombre:v.nombre, disciplina:v.disciplina, revision:v.revision,
        fecha:v.fecha, ubicacion:v.ubicacion||'', vigente:true};
    },
    resumen:function(o){
      var vigentes=(o.planos||[]).filter(function(p){ return p.vigente; }).length;
      return vigentes+' planos vigentes';
    },
    fila:function(p){
      return '<div><span class="pill" style="background:'+(p.vigente?'#15803d':'#64748b')+'">'+(p.vigente?'Vigente':'Reemplazado')+'</span> <b>'+S.esc(p.nombre)+'</b> - '+S.esc(p.disciplina)+' - revisión '+S.esc(p.revision)+' ('+S.fecha(p.fecha)+')</div>'+
        (p.ubicacion?'<div class="cr-muted">'+S.esc(p.ubicacion)+'</div>':'');
    }
  });
})();
