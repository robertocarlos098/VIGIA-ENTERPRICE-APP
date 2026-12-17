(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V || !window.PDFLib) return;

  var boton=document.createElement('button');
  boton.type='button';
  boton.className='btn';
  boton.dataset.inf='pdf';
  boton.textContent='Descargar PDF';
  var slot=document.getElementById('informe-slot');
  if(slot) slot.appendChild(boton);

  function prefs(){
    return window.VIGIA_PREFS ? VIGIA_PREFS.get() : {informe:{avance:true,incidencias:true,almacen:true,vencimientos:true,encabezado:'VIGIA - Informe diario',logo:''}, moneda:'RD$'};
  }
  function esDelDia(iso){
    var d=new Date(iso);
    return !isNaN(d.getTime()) && d.toDateString()===new Date().toDateString();
  }
  function lineasInforme(){
    var p=prefs(), inf=p.informe;
    var est=V.estado();
    var lineas=[inf.encabezado||'VIGIA - Informe diario', new Date().toLocaleDateString('es-DO',{weekday:'long',day:'2-digit',month:'long',year:'numeric'}), ''];
    var activas=est.obras.filter(function(o){ return !o.archivada; });
    lineas.push('Obras activas: '+activas.length+'. Entradas de bitácora de hoy: '+est.entradas.filter(function(e){ return esDelDia(e.fecha); }).length+'.');
    lineas.push('');
    activas.forEach(function(o){
      var cabecera=o.name+' ('+o.code+') - '+(o.zone||'');
      if(inf.avance) cabecera+=' - avance '+o.avance+'%';
      cabecera+=' - responsable: '+(o.resp||'-');
      if(o.monto && window.VIGIA_PREFS) cabecera+=' - monto: '+VIGIA_PREFS.monto(o.monto);
      lineas.push(cabecera);
      if(inf.incidencias){
        (o.evidencias||[]).filter(function(x){ return esDelDia(x.fecha); }).forEach(function(x){
          lineas.push('   Evidencia: '+x.estado+': '+x.texto);
        });
      }
      if(inf.almacen){
        (o.almacen||[]).forEach(function(x){
          if(Number(x.cant)<=Number(x.minimo)) lineas.push('   Almacén bajo mínimo: '+x.material+' ('+x.cant+' '+x.unidad+')');
        });
      }
      if(inf.vencimientos){
        (o.vencimientos||[]).forEach(function(v){
          var d=new Date(v.fecha+'T00:00:00');
          var dias=Math.round((d-new Date(new Date().setHours(0,0,0,0)))/86400000);
          if(dias<=30) lineas.push('   Vencimiento: '+v.tipo+' '+v.nombre+' ('+(dias<0?'vencido':'en '+dias+' días')+')');
        });
      }
      lineas.push('');
    });
    return lineas;
  }

  async function generar(){
    var p=prefs();
    var doc=await PDFLib.PDFDocument.create();
    var fuente=await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    var negrita=await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
    var margen=50, tam=10, alto=15, ancho=595-margen*2;
    var pagina=doc.addPage([595,842]);
    var y=842-margen;
    if(p.informe && p.informe.logo){
      var logo=null;
      try{
        logo = p.informe.logo.indexOf('image/png')>0 ? await doc.embedPng(p.informe.logo) : await doc.embedJpg(p.informe.logo);
      }catch(e){ logo=null; }
      if(logo){
        var escala=60/Math.max(logo.width, logo.height);
        pagina.drawImage(logo,{x:595-margen-logo.width*escala,y:842-margen-logo.height*escala+10,width:logo.width*escala,height:logo.height*escala});
      }
    }
    function escribir(texto, fuenteUsada, tamano){
      var palabras=String(texto).split(' '), linea='';
      var fin=function(){
        if(y<margen){ pagina=doc.addPage([595,842]); y=842-margen; }
        pagina.drawText(linea,{x:margen,y:y,size:tamano,font:fuenteUsada});
        y-=alto;
        linea='';
      };
      palabras.forEach(function(s){
        var prueba=linea?linea+' '+s:s;
        if(fuenteUsada.widthOfTextAtSize(prueba,tamano)>ancho){ fin(); linea=s; } else { linea=prueba; }
      });
      if(linea||!String(texto).length) fin();
    }
    var lineas=lineasInforme();
    lineas.forEach(function(l,i){ escribir(l, i===0?negrita:fuente, i===0?14:tam); });
    return doc.save();
  }

  boton.addEventListener('click', function(){
    generar().then(function(bytes){
      var blob=new Blob([bytes],{type:'application/pdf'});
      var url=URL.createObjectURL(blob);
      var a=document.createElement('a');
      a.href=url;
      a.download='informe-diario-'+new Date().toISOString().slice(0,10)+'.pdf';
      document.body.appendChild(a);
      a.click();
      setTimeout(function(){ URL.revokeObjectURL(url); a.remove(); },1000);
    }).catch(function(){
      V.mostrarEstado('No se pudo generar el PDF.');
    });
  });
})();
