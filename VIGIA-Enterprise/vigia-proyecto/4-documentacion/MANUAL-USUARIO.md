# Manual de usuario de VIGIA

Este manual explica cómo usar VIGIA en el día a día de la obra.

## 1. Abrir la aplicación

Abra el archivo VIGIA-publica.html en el navegador, o la dirección que le haya dado el administrador.

## 2. Obras

- **Agregar obra:** en la sección Bitácora legal, pulse "Agregar obra". Escriba nombre, código y lugar. Las coordenadas son opcionales; si las escribe, use el formato 18.55, -69.95.
- **Opciones de una obra:** pulse los tres puntos de la tarjeta para editar la obra o archivarla.
- **Obras archivadas:** una obra archivada deja de aparecer en la lista, el mapa y el cronograma, pero sus datos se conservan. Desde la sección Obras archivadas puede recuperarla o eliminarla definitivamente. Antes de eliminarla definitivamente, la aplicación ofrece descargar un respaldo.
- **Abrir sesión:** cada tarjeta abre la sesión de la obra, donde se registran evidencias, equipos, herramientas, almacén, notas, fotos, fechas y vencimientos.

## 3. Bitácora legal

- Cada entrada queda registrada con fecha, tipo y estado.
- **Las entradas no se pueden eliminar ni modificar.** Si se cometió un error, registre una nueva entrada que lo aclare.
- Use los filtros de tipo y estado para buscar entradas.

## 4. Mapa y lugares

- En el mapa, marque el área de cada obra con "Marcar área": toque cada esquina del sector y pulse "Cerrar área".
- Los lugares (sectores, barrios y calles) se administran con el botón Lugares.

## 5. Cronograma y vencimientos

- En la sesión de la obra, indique la fecha de inicio y la de entrega.
- Registre permisos, seguros, inspecciones y certificaciones con su fecha de vencimiento.
- Los vencimientos de 7 días o menos aparecen como aviso en la parte superior. Pulse "Entendido" para ocultarlo; el vencimiento sigue registrado.

## 6. Informe diario

Pulse "Informe diario (PDF)". Se abrirá el diálogo de impresión. Para guardarlo como PDF, elija "Guardar como PDF".

## 7. Fotos

- En la sesión de la obra, pulse "Subir fotos".
- Para mostrar una foto en el mapa, pulse "Al GPS" debajo de ella.

## 8. Ajustes

- Datos del usuario: nombre, cargo, correo, empresa y teléfono. Aparecen como responsable en las entradas nuevas.
- Tema claro u oscuro, estilo del mapa y uso de la ubicación. Cada cambio se guarda al momento.
- En "Motor de sincronización" puede ver si los datos se guardan en el servidor y sincronizarlos manualmente.

## 9. Si algo no se guarda

La aplicación muestra un aviso en rojo en la parte superior. Si el aviso dice que el navegador no tiene espacio, elimine fotos antiguas y vuelva a intentarlo.

## 10. Bitácora: firma, seguimiento y búsqueda

- Cada entrada nueva queda firmada. Con "Verificar integridad" la aplicación revisa que ninguna entrada haya sido alterada.
- Para corregir, aprobar, resolver o adjuntar un archivo a una entrada, use el botón "Seguimiento" o "Adjuntar" de esa fila. Se crea un registro nuevo que apunta al original; el original no cambia.
- En "Agregar entrada" puede elegir una plantilla y registrar su ubicación (requiere permiso en Ajustes).
- La búsqueda y el rango de fechas filtran la tabla. "Exportar CSV" descarga lo que esté visible.
- La aprobación queda con el nombre registrado en Ajustes. No es una firma verificada hasta que exista el inicio de sesión.

## 11. Respaldos y datos del servidor

- **Restaurar una obra:** en Ajustes, sección Almacenamiento, seleccione el archivo de respaldo (.json) y pulse "Restaurar obra desde respaldo". No se restaura una obra si ya existe una con el mismo identificador.
- **Las entradas de bitácora de un respaldo no se vuelven a agregar:** la bitácora no admite cambios, y volver a insertarlas rompería su cadena de firmas.
- **Cargar datos del servidor:** en Ajustes, sección Servidor, reemplaza los datos de este navegador por los guardados en el servidor. Pide confirmación antes de hacerlo.

## 12. Modo obra (celular)

- Pulse "Modo obra" en la parte superior. Verá tres botones grandes: nueva entrada de bitácora, subir foto a una obra y ver las obras.
- Debajo aparecen los pendientes del día: vencimientos de 7 días o menos, obras con la fecha de entrega vencida, almacén bajo mínimo, herramientas en reparación o perdidas, y entradas de bitácora sin resolver. Pulse "Abrir" para ir a la obra.

## 13. Buscar en todo

- El campo "Buscar en todo", arriba de la página, encuentra obras, lugares, entradas de bitácora y notas. Escriba al menos dos letras.
- Al elegir una obra se abre su sesión. Al elegir una entrada, la bitácora se filtra con ese texto. Al elegir un lugar, se abre la ventana de lugares.

## 14. Historial de la obra

- Dentro de la sesión de cada obra, la sección "Historial de la obra" reúne en orden cronológico las evidencias, equipos, herramientas, almacén, notas, fotos y entradas de bitácora de esa obra.

## 15. Respaldo completo

- En Ajustes, sección Almacenamiento, "Descargar respaldo completo" guarda todas las obras, entradas de bitácora y lugares en un solo archivo.
- "Restaurar respaldo completo" reemplaza los datos de este navegador por los del archivo. Pide confirmación antes de hacerlo.
- El respaldo no incluye los datos de usuario de Ajustes ni la clave de acceso al servidor, que se guardan aparte.

## 16. Modelo BIM y avance por elemento

- En la sesión de la obra, sección "Modelo BIM y avance", cargue el archivo IFC del modelo (hasta 30 MB).
- La app lista los elementos (columnas, losas, muros, vigas y otros) con su planta.
- Marque cada elemento como Pendiente, En proceso o Construido. El porcentaje de avance se calcula por planta y para la obra.
- Al registrar una incidencia puede elegir el elemento del modelo donde ocurrió; la incidencia y la bitácora quedan ligadas a ese elemento.
- "Quitar modelo" borra solo el registro de la obra; el archivo IFC original no se modifica.
- La vista muestra la lista y el avance; no es un visor 3D.

## 17. Inicio de sesión

- Cada vez que se abre VIGIA se pide usuario y contraseña. Sin inicio de sesión no se ve la app.
- La primera vez, sin usuarios creados, la pantalla pide crear la cuenta del administrador.
- "Recordar Usuario" guarda solo el nombre de usuario en este navegador, nunca la contraseña.
- Cinco intentos fallidos bloquean al usuario durante 15 minutos.
- "Cerrar sesión" aparece arriba junto a Ajustes.
- Para abrir la app desde el archivo VIGIA-publica.html, el servidor debe estar corriendo en la misma computadora, en el puerto 3000.
- Roles: administrador (todo), residente (leer y modificar), supervisor (solo leer) y cliente (solo leer).
- Los datos de las obras siguen guardándose en cada navegador hasta que exista la base de datos compartida.
