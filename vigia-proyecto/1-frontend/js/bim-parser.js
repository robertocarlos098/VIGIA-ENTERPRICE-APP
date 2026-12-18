(function(){
  'use strict';

  var ELEMENTOS={
    IFCWALL:1, IFCWALLSTANDARDCASE:1, IFCSLAB:1, IFCCOLUMN:1, IFCBEAM:1, IFCFOOTING:1, IFCSTAIR:1,
    IFCDOOR:1, IFCWINDOW:1, IFCPILE:1, IFCROOF:1, IFCRAILING:1, IFCPLATE:1, IFCMEMBER:1, IFCCOVERING:1
  };
  var LIMITE=20000;

  /* Separa los argumentos de nivel superior respetando cadenas y parentesis. */
  function separarArgumentos(texto){
    var partes=[], actual='', profundidad=0, comilla=false;
    for(var i=0;i<texto.length;i++){
      var c=texto[i];
      if(c==="'"){ comilla=!comilla; actual+=c; continue; }
      if(!comilla){
        if(c==='(') profundidad++;
        if(c===')') profundidad--;
        if(c===',' && profundidad===0){ partes.push(actual.trim()); actual=''; continue; }
      }
      actual+=c;
    }
    partes.push(actual.trim());
    return partes;
  }
  function texto(arg){
    if(!arg || arg.charAt(0)!=="'") return '';
    return arg.slice(1, -1).replace(/''/g, "'");
  }
  function referencias(arg){
    var ids=[];
    var re=/#(\d+)/g, m;
    while((m=re.exec(arg||''))) ids.push(m[1]);
    return ids;
  }

  /* Lee un archivo IFC en texto y devuelve sus elementos con la planta a la que pertenecen. */
  function leer(contenido){
    if(typeof contenido!=='string' || contenido.indexOf('ISO-10303-21')===-1){
      return {error:'El archivo no es un modelo IFC válido.'};
    }
    var entidades={};
    var lineas=contenido.split(/;\s*\r?\n/);
    lineas.forEach(function(linea){
      var m=/^\s*#(\d+)\s*=\s*([A-Z0-9]+)\s*\((.*)\)\s*$/s.exec(linea);
      if(!m) return;
      entidades[m[1]]={tipo:m[2], args:separarArgumentos(m[3])};
    });

    var nombresPlanta={};
    Object.keys(entidades).forEach(function(id){
      var e=entidades[id];
      if(e.tipo==='IFCBUILDINGSTOREY') nombresPlanta[id]=texto(e.args[2]) || 'Sin nombre';
    });

    var plantaDe={};
    Object.keys(entidades).forEach(function(id){
      var e=entidades[id];
      if(e.tipo!=='IFCRELCONTAINEDINSPATIALSTRUCTURE') return;
      var planta=referencias(e.args[5])[0];
      var nombre=nombresPlanta[planta] || 'Sin planta';
      referencias(e.args[4]).forEach(function(elemento){ plantaDe[elemento]=nombre; });
    });

    var elementos=[];
    Object.keys(entidades).forEach(function(id){
      var e=entidades[id];
      if(!ELEMENTOS[e.tipo]) return;
      elementos.push({
        guid: texto(e.args[0]) || ('sin-guid-'+id),
        clase: e.tipo,
        nombre: texto(e.args[2]) || e.tipo,
        planta: plantaDe[id] || 'Sin planta'
      });
    });
    if(elementos.length>LIMITE) return {error:'El modelo tiene más de '+LIMITE+' elementos. Divídalo por partes.'};
    if(!elementos.length) return {error:'No se encontraron elementos de construcción en el modelo.'};

    var plantas=Object.keys(nombresPlanta).map(function(id){ return nombresPlanta[id]; });
    return {elementos:elementos, plantas:plantas};
  }

  window.VIGIA_BIM_PARSER={ leer:leer, separarArgumentos:separarArgumentos };
})();
