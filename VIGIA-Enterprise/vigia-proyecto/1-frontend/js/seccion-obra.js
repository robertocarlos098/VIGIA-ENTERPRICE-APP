(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  function esc(s){
    return String(s==null?'':s).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function identificador(p){ return p+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
  function obraActual(){
    var id=V.obraSesion();
    return id ? V.estado().obras.find(function(x){ return x.id===id; }) : null;
  }
  function dinero(n){
    var moneda=window.VIGIA_PREFS ? VIGIA_PREFS.get().moneda : 'RD$';
    var cifra=Number(n||0).toLocaleString('es-DO',{minimumFractionDigits:2, maximumFractionDigits:2});
    return moneda==='ninguna' ? cifra : moneda+' '+cifra;
  }
  function fecha(iso){
    return window.VIGIA_PREFS ? VIGIA_PREFS.fechaCorta(iso) : String(iso||'').slice(0,10);
  }
  function campoHtml(c){
    var req=c.requerido ? ' required' : '';
    var ancho=c.completo ? ' class="full"' : '';
    var nombre=' name="'+c.nombre+'"';
    var control;
    if(c.tipo==='select'){
      control='<select class="sel"'+nombre+req+'>'+c.opciones.map(function(o){ return '<option>'+esc(o)+'</option>'; }).join('')+'</select>';
    } else if(c.tipo==='textarea'){
      control='<textarea class="inp"'+nombre+' rows="2" maxlength="400"'+req+'></textarea>';
    } else if(c.tipo==='number'){
      control='<input class="inp" type="number" step="'+(c.paso||'any')+'"'+(c.min!=null?' min="'+c.min+'"':'')+(c.max!=null?' max="'+c.max+'"':'')+nombre+req+'>';
    } else {
      control='<input class="inp" type="'+(c.tipo||'text')+'" maxlength="160"'+nombre+req+'>';
    }
    return '<label'+ancho+'>'+esc(c.etiqueta)+control+'</label>';
  }
  function leerCampos(form, campos){
    var v={};
    campos.forEach(function(c){
      var el=form.elements[c.nombre];
      if(!el) return;
      if(c.tipo==='number') v[c.nombre]=el.value==='' ? null : Number(el.value);
      else v[c.nombre]=String(el.value||'').trim();
    });
    return v;
  }
  function valorFila(boton){
    var fila=boton.closest('.ax-fila');
    var campo=fila ? fila.querySelector('[data-campo-fila]') : null;
    return campo ? campo.value.trim() : '';
  }

  /*
    cfg: {
      id, titulo, boton, clave (campo de la obra donde se guarda la lista), campos [], vacio,
      validar(valores, obra) -> texto de error o null,
      alta(valores, obra) -> registro nuevo,
      acciones {nombre: function(obra, registro, valorFila) -> texto de error o null},
      fila(registro, obra) -> html,
      resumen(obra) -> texto corto
    }
  */
  function crear(cfg){
    var ancla=document.getElementById('ses-cron');
    var bloque=document.createElement('div');
    bloque.className='sec';
    bloque.id=cfg.id;
    var formHtml=cfg.campos && cfg.campos.length ?
      '<form id="'+cfg.id+'-form" class="ax-form">'+cfg.campos.map(campoHtml).join('')+
      '<p class="err-form full" id="'+cfg.id+'-error" role="alert"></p>'+
      '<div class="fbtns full"><button type="submit" class="btn blue">'+esc(cfg.boton)+'</button></div></form>' : '';
    bloque.innerHTML='<div class="sh"><h4>'+esc(cfg.titulo)+'</h4><span class="cr-muted" id="'+cfg.id+'-resumen"></span></div>'+
      formHtml+'<div id="'+cfg.id+'-lista" class="ax-lista"></div>';
    if(ancla) ancla.parentNode.insertBefore(bloque, ancla);

    var form=document.getElementById(cfg.id+'-form');
    var error=document.getElementById(cfg.id+'-error');
    if(form){
      form.addEventListener('submit', function(e){
        e.preventDefault();
        var o=obraActual();
        if(!o){ error.textContent='Abra primero una obra.'; return; }
        var valores=leerCampos(form, cfg.campos);
        var mensaje=cfg.validar ? cfg.validar(valores, o) : null;
        if(mensaje){ error.textContent=mensaje; return; }
        error.textContent='';
        o[cfg.clave]=(o[cfg.clave]||[]).concat([cfg.alta(valores, o)]);
        V.guardarEntradas();
        form.reset();
        pintar();
      });
    }

    document.getElementById(cfg.id+'-lista').addEventListener('click', function(e){
      var b=e.target.closest('[data-accion]');
      if(!b || !cfg.acciones || !cfg.acciones[b.dataset.accion]) return;
      var o=obraActual();
      if(!o) return;
      var registro=(o[cfg.clave]||[]).find(function(r){ return r.id===b.dataset.id; });
      if(!registro) return;
      var mensaje=cfg.acciones[b.dataset.accion](o, registro, valorFila(b));
      if(mensaje){ V.avisar(mensaje, false); return; }
      V.guardarEntradas();
      pintar();
    });

    function pintar(){
      var o=obraActual();
      var cont=document.getElementById(cfg.id+'-lista');
      var res=document.getElementById(cfg.id+'-resumen');
      if(!cont) return;
      if(!o){ cont.innerHTML=''; res.textContent=''; return; }
      var lista=(o[cfg.clave]||[]).slice().reverse();
      res.textContent=cfg.resumen ? cfg.resumen(o) : '';
      cont.innerHTML=lista.length ? lista.map(function(r){ return '<div class="ax-fila">'+cfg.fila(r, o)+'</div>'; }).join('')
        : '<p class="empty-s">'+esc(cfg.vacio)+'</p>';
    }

    window.VIGIA_HOOKS=(window.VIGIA_HOOKS||[]).concat([pintar]);
    pintar();
  }

  window.VIGIA_SECCION={ crear:crear, esc:esc, dinero:dinero, fecha:fecha, identificador:identificador, obraActual:obraActual };
})();
