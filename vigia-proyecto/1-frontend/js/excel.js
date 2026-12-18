(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.XLSX) return;

  var barra=document.querySelector('.bit-barra .bit-acciones');
  if(barra){
    var boton=document.createElement('button');
    boton.type='button';
    boton.className='btn';
    boton.id='bit-excel';
    boton.textContent='Exportar Excel';
    barra.appendChild(boton);
  }

  function hojaDe(filas, nombre){
    var hoja=XLSX.utils.json_to_sheet(filas.length?filas:[{'Sin datos':''}]);
    return {hoja:hoja, nombre:nombre};
  }

  function exportar(){
    var est=V.estado();
    var libro=XLSX.utils.book_new();
    var bitacora=V.entradas().map(function(e){
      var obra=est.obras.find(function(o){ return o.id===e.obra; });
      return {Fecha:e.fecha, Tipo:e.tipo, Clase:e.clase||'Registro', Actividad:e.act, Responsable:e.resp,
        Obra:obra?obra.name:'General', Estado:e.estado, Ubicacion:e.ubicacion||'', Firma:e.hash||''};
    });
    var almacen=[];
    est.obras.forEach(function(o){
      (o.almacen||[]).forEach(function(x){
        almacen.push({Obra:o.name, Material:x.material, Cantidad:x.cant, Unidad:x.unidad, Minimo:x.minimo,
          Estado:Number(x.cant)<=Number(x.minimo)?'Bajo mínimo':'Normal'});
      });
    });
    var cronograma=est.obras.map(function(o){
      return {Obra:o.name, Inicio:o.cronoInicio||'', Entrega:o.cronoEntrega||'', Avance:o.avance,
        Archivada:o.archivada?'Sí':'No'};
    });
    [hojaDe(bitacora,'Bitacora'), hojaDe(almacen,'Almacen'), hojaDe(cronograma,'Cronograma')].forEach(function(h){
      XLSX.utils.book_append_sheet(libro, h.hoja, h.nombre);
    });
    XLSX.writeFile(libro, 'vigia-'+new Date().toISOString().slice(0,10)+'.xlsx');
  }

  document.addEventListener('click', function(e){
    if(e.target.closest('#bit-excel')) exportar();
  });
})();
