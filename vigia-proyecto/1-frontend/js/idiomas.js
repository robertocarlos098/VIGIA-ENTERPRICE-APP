/* Traducciones de la interfaz. La clave es el texto en espanol original; si no hay traduccion, se muestra el original. */
(function(){
  'use strict';

  var V=window.VIGIA;
  if(!V) return;

  var TEXTOS={
    en:{
      "Ajustes": "Settings",
      "GPS - Obras": "GPS - Projects",
      "Toca un marcador para ver su tarjeta.": "Tap a marker to see its card.",
      "Mi ubicación": "My location",
      "Marcar área": "Mark area",
      "Quitar área": "Remove area",
      "Lugares": "Places",
      "Deshacer punto": "Undo point",
      "Cerrar área": "Close area",
      "Cancelar": "Cancel",
      "Obras": "Projects",
      "Bitácora legal": "Legal log",
      "Entradas registradas": "Recorded entries",
      "Tipo": "Type",
      "Estado": "Status",
      "Agregar": "Add",
      "Generar PDF": "Generate PDF",
      "FECHA": "DATE",
      "TIPO": "TYPE",
      "ACTIVIDAD": "ACTIVITY",
      "RESPONSABLE": "RESPONSIBLE",
      "OBRA": "PROJECT",
      "FOTOS": "PHOTOS",
      "ESTADO": "STATUS",
      "No hay entradas con estos filtros.": "No entries match these filters.",
      "Nueva obra": "New project",
      "Cerrar": "Close",
      "Nombre": "Name",
      "Código (ej. PTE-N)": "Code (e.g. PTE-N)",
      "Descripción de la etapa": "Stage description",
      "Lugar (sector, barrio o calle)": "Place (sector, neighborhood or street)",
      "Zona": "Zone",
      "Coordenadas": "Coordinates",
      "Responsable": "Person in charge",
      "Monto": "Amount",
      "Avance (%)": "Progress (%)",
      "Activo": "Active",
      "Pendiente": "Pending",
      "Crítico": "Critical",
      "Guardar obra": "Save project",
      "Nueva entrada de bitácora": "New log entry",
      "Fecha y hora": "Date and time",
      "ACTA": "MINUTES",
      "OBSERVACIÓN": "OBSERVATION",
      "NO CONFORMIDAD": "NONCONFORMITY",
      "Actividad": "Activity",
      "Obra": "Project",
      "Aprobado": "Approved",
      "Crítica": "Critical",
      "Guardar entrada": "Save entry",
      "Actividad reciente": "Recent activity",
      "Ubicación": "Location",
      "Marcar área en GPS": "Mark area on GPS",
      "Evidencias de estado": "Status evidence",
      "Equipos de trabajo": "Work crews",
      "Herramientas": "Tools",
      "Stock de almacén": "Warehouse stock",
      "Bloc de notas": "Notes",
      "Fotos": "Photos",
      "Subir fotos": "Upload photos",
      "Sin fotos aún. Sube la primera foto.": "No photos yet. Upload the first photo.",
      "Las acciones se registran también en la bitácora legal.": "Actions are also recorded in the legal log.",
      "Elige qué quieres registrar.": "Choose what to record.",
      "Nueva obra con nombre, código y lugar": "New project with name, code and place",
      "Entrada de bitácora": "Log entry",
      "Registro legal con tipo y estado": "Legal record with type and status",
      "Evidencia de estado": "Status evidence",
      "Avance, riesgo o incidencia, con foto opcional": "Progress, risk or incident, with optional photo",
      "Equipo de trabajo": "Work crew",
      "Cuadrilla, rol y turno": "Crew, role and shift",
      "Herramienta": "Tool",
      "Cantidad y estado": "Quantity and status",
      "Material con mínimo y alerta": "Material with minimum and alert",
      "Nota libre por obra": "Free note per project",
      "Guardar": "Save",
      "Sectores, barrios y calles donde están las obras.": "Sectors, neighborhoods and streets where the projects are.",
      "Sector": "Sector",
      "Barrio": "Neighborhood",
      "Calle": "Street",
      "Agregar lugar": "Add place",
      "Al quitar un lugar, las obras que lo usan conservan su zona escrita.": "When a place is removed, the projects that use it keep their written zone.",
      "Configuración": "Settings",
      "Los cambios se guardan en este navegador al momento.": "Changes are saved in this browser right away.",
      "Usuario": "User",
      "Nombre completo": "Full name",
      "Cargo": "Position",
      "Sin definir": "Not set",
      "Administrador": "Administrator",
      "Residente de obra": "Site engineer",
      "Supervisor": "Supervisor",
      "Maestro de obra": "Foreman",
      "Cliente": "Client",
      "Otro": "Other",
      "Correo electrónico": "Email",
      "Empresa": "Company",
      "Teléfono": "Phone",
      "Apariencia": "Appearance",
      "Tema": "Theme",
      "Claro u oscuro": "Light or dark",
      "Claro": "Light",
      "Oscuro": "Dark",
      "Mapa y ubicación": "Map and location",
      "Mostrar el mapa": "Show the map",
      "Estilo del mapa": "Map style",
      "Calles": "Streets",
      "Satélite": "Satellite",
      "Usar mi ubicación": "Use my location",
      "Permite ubicarte en el mapa cuando lo pidas": "Lets the map show you when you ask",
      "Alta precisión": "High accuracy",
      "Más exacta, pero usa más batería": "More accurate, but uses more battery",
      "Notificaciones": "Notifications",
      "Avisar de obras críticas": "Alert for critical projects",
      "Recordatorio de bitácora": "Log reminder",
      "Las notificaciones del sistema no están activas en esta versión.": "System notifications are not active in this version.",
      "Almacenamiento": "Storage",
      "Uso en este navegador": "Use in this browser",
      "Entradas de bitácora": "Log entries",
      "Eliminar todas las fotos": "Delete all photos",
      "Restaurar una obra": "Restore a project",
      "Archivo de respaldo (.json) descargado desde una obra": "Backup file (.json) downloaded from a project",
      "Restaurar obra desde respaldo": "Restore project from backup",
      "Motor de sincronización": "Sync engine",
      "Servidor": "Server",
      "Dirección del servidor": "Server address",
      "Vacío si la aplicación se abre desde el mismo servidor": "Leave empty if the app opens from the same server",
      "Clave de acceso": "Access key",
      "Solo si el servidor la requiere. Se guarda en este navegador": "Only if the server requires it. Saved in this browser",
      "Probar conexión": "Test connection",
      "Cargar datos del servidor": "Load server data",
      "Privacidad": "Privacy",
      "Borrar todos los datos de este navegador": "Delete all data in this browser",
      "Listo": "Done",
      "Confirmar": "Confirm",
      "Descargar respaldo": "Download backup",
      "Aceptar": "OK",
      "Modo obra": "Field mode",
      "Buscar en todo": "Search everything",
      "Filtrar entradas": "Filter entries",
      "Verificar integridad": "Verify integrity",
      "Exportar CSV": "Export CSV",
      "Exportar Excel": "Export Excel",
      "Descargar PDF": "Download PDF",
      "Seguimiento": "Follow-up",
      "Adjuntar": "Attach",
      "Pendientes de hoy": "Today's pending items",
      "Historial de la obra": "Project history",
      "Abrir sesión": "Open session",
      "Sin foto": "No photo",
      "Editar": "Edit",
      "Archivar": "Archive",
      "Recuperar": "Restore",
      "Eliminar definitivamente": "Delete permanently",
      "Obras archivadas": "Archived projects",
      "Cronograma y vencimientos": "Schedule and deadlines",
      "Informe diario (PDF)": "Daily report (PDF)",
      "Importar ajustes": "Import settings",
      "Exportar ajustes": "Export settings",
      "Avance": "Progress",
      "fotos": "photos",
      "Sin fotos": "No photos",
      "Restaurar valores de fábrica": "Restore factory settings",
      "Idioma": "Language",
      "Formato de fecha": "Date format",
      "Moneda": "Currency",
      "Unidad de área": "Area unit",
      "Unidad de longitud": "Length unit",
      "Tamaño del texto": "Text size",
      "Alto contraste": "High contrast",
      "Inicio de jornada": "Shift start",
      "Fin de jornada": "Shift end",
      "Informe diario en PDF": "Daily PDF report",
      "Encabezado": "Header",
      "Logo de la empresa": "Company logo",
      "Plantillas de bitácora propias": "Custom log templates",
      "Tipos de vencimiento propios": "Custom deadline types",
      "Copia de preferencias": "Preferences backup",
      "Versión": "Version",
      "Formato y unidades": "Format and units",
      "Pantalla": "Display",
      "Jornada y avisos": "Shift and alerts",
      "Control legal de obra": "Legal construction control"
    }
  };

  /* Busqueda inversa: traduccion -> texto original en espanol, para reconocer textos ya traducidos. */
  var ORIGEN={};
  Object.keys(TEXTOS).forEach(function(lang){
    Object.keys(TEXTOS[lang]).forEach(function(clave){
      ORIGEN[TEXTOS[lang][clave]]=clave;
    });
  });

  var idioma='es';
  var IGNORAR={SCRIPT:1, STYLE:1, NOSCRIPT:1, TEXTAREA:1};

  function traducirTexto(original){
    if(idioma==='es') return original;
    var tabla=TEXTOS[idioma];
    var base=original.trim();
    if(ORIGEN[base]) base=ORIGEN[base];
    if(tabla[base]) return original.replace(original.trim(), tabla[base]);
    var claves=Object.keys(tabla).filter(function(k){ return k.length>=4; })
      .sort(function(a,b){ return b.length-a.length; });
    var resultado=original;
    claves.forEach(function(k){
      if(resultado.indexOf(k)!==-1) resultado=resultado.split(k).join(tabla[k]);
    });
    return resultado;
  }

  function recorrer(){
    var recorredor=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var nodos=[], n;
    while((n=recorredor.nextNode())){
      if(n.parentNode && IGNORAR[n.parentNode.nodeName]) continue;
      if(!n.textContent.trim()) continue;
      nodos.push(n);
    }
    return nodos;
  }

  function aplicar(){
    recorrer().forEach(function(nodo){
      /* Si el texto cambio fuera del traductor, ese nuevo texto pasa a ser el original. */
      if(nodo.__vigiaUltimo===undefined || nodo.textContent!==nodo.__vigiaUltimo){
        nodo.__vigiaEs=nodo.textContent;
        if(ORIGEN[nodo.__vigiaEs.trim()]) nodo.__vigiaEs=nodo.__vigiaEs.replace(nodo.__vigiaEs.trim(), ORIGEN[nodo.__vigiaEs.trim()]);
      }
      var destino=traducirTexto(nodo.__vigiaEs);
      if(nodo.textContent!==destino){
        nodo.textContent=destino;
      }
      nodo.__vigiaUltimo=nodo.textContent;
    });
    document.querySelectorAll('[placeholder]').forEach(function(el){
      if(el.__vigiaEsPh===undefined) el.__vigiaEsPh=el.getAttribute('placeholder');
      var destino=idioma==='es' ? el.__vigiaEsPh : (TEXTOS[idioma][String(el.__vigiaEsPh).trim()] || el.__vigiaEsPh);
      if(el.getAttribute('placeholder')!==destino) el.setAttribute('placeholder', destino);
    });
  }

  function fijarIdioma(valor){
    idioma=TEXTOS[valor] ? valor : 'es';
    document.documentElement.setAttribute('lang', idioma==='en' ? 'en-US' : 'es');
    aplicar();
  }

  var observador=new MutationObserver(function(){ if(idioma!=='es') aplicar(); });
  observador.observe(document.body, {childList:true, subtree:true, characterData:true});

  window.VIGIA_IDIOMAS={ fijar:fijarIdioma, actual:function(){ return idioma; }, disponibles:[['es','Español'],['en','English (US)']] };
})();
