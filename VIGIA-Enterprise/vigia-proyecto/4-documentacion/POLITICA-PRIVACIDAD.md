# Política de privacidad (BORRADOR)

> Este documento es un borrador técnico. Debe ser revisado por un abogado antes de publicarse.

## Datos que se registran

- Nombres de personas responsables, equipos de trabajo y roles.
- Nombres, códigos, ubicaciones y montos de obras.
- Fotografías de obras, que pueden mostrar personas.
- Registros de bitácora, evidencias, incidencias y notas.

## Dónde se guardan

- En el navegador del usuario, mientras no exista la base de datos del servidor.
- En el servidor configurado por el responsable, en la carpeta indicada por DATA_DIR.
- Las copias de respaldo diarias se guardan en la carpeta respaldos dentro de DATA_DIR. Se conservan las últimas 30.

## Finalidad

Registrar el control legal de las obras: avance, evidencias, incidencias y vencimientos de permisos.

## Conservación

Las entradas de la bitácora legal no pueden eliminarse desde la aplicación. El tiempo de conservación fuera de la aplicación debe definirlo el responsable del tratamiento según la normativa aplicable.

## Derechos y responsable

Pendiente de definir: identidad del responsable del tratamiento, medio de contacto y procedimiento para ejercer derechos de acceso, rectificación y supresión.

## Seguridad

- El servidor puede exigir una clave de acceso para escribir datos (variable API_TOKEN).
- El acceso desde internet debe hacerse con HTTPS.
