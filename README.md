# Nexgile + VIGIA: dos apps comunicadas

Un solo backend sirve y comunica las dos aplicaciones sin mezclarlas:

- / area publica VIGIA. El cliente entra con su sesion de Supabase.
- /instalar misma area publica con la opcion Instalar VIGIA. Este es
  el link para compartir con clientes y poner en la pagina web.
- /privada area privada Nexgile ConstructIQ. Primero aparece la sesion
  VIGIA ADMIN; el usuario y la contrasena se verifican en el servidor.
- Las dos apps tienen un solo boton visible Cerrar sesion en la barra
  superior. En la publica cierra la sesion de Supabase; en la privada
  borra el token del navegador y lo revoca en el servidor.
  La pantalla tambien se ve al abrir el HTML suelto, pero entrar solo
  funciona desde Render en /privada, donde vive el backend.

## Como se comunican

Cliente guarda una obra en la publica
-> el backend valida su token de Supabase
-> guarda el estado en PostgreSQL con control de version
-> lo traduce a la privada: cliente, proyecto con presupuesto, avance y
   GPS, documentos, tareas y auditoria.

Tu editas en la privada avance, presupuesto, responsable, zona, estado o
publicacion de un proyecto venido de la publica
-> la obra del cliente se actualiza. Documento o tarea que creas en la
privada para ese proyecto le llega como evidencia o entrada, sin
duplicarse al resincronizar. Borrar el proyecto en la privada archiva la
obra, no destruye datos.

## Estructura empresarial numerada

- 01-Backend/server.js: servidor unico y API de comunicacion.
- 02-Frontend/01-Publica/index.html: VIGIA publica real, con wallpapers,
  clima en GPS e inicio de sesion de clientes.
- 02-Frontend/02-Privada/index.html: Nexgile privada con sesion
  VIGIA ADMIN y puente al backend.
- 02-Frontend/03-Compartido/: configuracion publica, manifiesto instalable,
  service worker e iconos de VIGIA.
- 03-API-Keys/.env.example: nombres de variables, sin valores reales.
- 03-API-Keys/01-guia-api-keys.md: de donde sale cada clave y donde va.
- 04-Env/01-variables.md: que es cada variable.
- 05-Content-View/01-guia-despliegue.md: pasos para subir hoy.
- 05-Content-View/02-auditoria-api-real.md: auditoria de la API real.
- 06-Pruebas/prueba-comunicacion.js: prueba real de ida y vuelta.
- 06-Pruebas/prueba-lanzamiento.js: mes gratis, vencimiento y respaldo.
- 06-Pruebas/prueba-estabilidad.js: 70 ingenieros en paralelo y fotos
  fuera del estado/HTML.
- render.yaml: despliegue en Render. Procfile y Dockerfile: Railway,
  Heroku, Fly.io, VPS o cualquier plataforma con Node o Docker.

## Comandos

- npm install
- npm test
- npm start

En produccion el servidor se niega a arrancar si faltan DATABASE_URL,
SUPABASE_URL, SUPABASE_ANON_KEY o el acceso del administrador, para no
desplegar una app a medias.

## Lanzamiento: mes gratis, cobro y respaldo

- Cada cliente nuevo tiene un solo mes gratis desde su primer ingreso,
  guardado en el servidor. Al vencer puede ver y exportar, pero no
  guardar cambios hasta renovar en Ajustes > Alquiler de VIGIA.
- El cobro es PayPal en modo live: credenciales y webhook en Render >
  Environment, precios en VIGIA ADMIN > Configuracion > Cobro PayPal.
  Al pagar, el alquiler se activa solo y se suma al tiempo restante.
- Registro de clientes nuevos: VIGIA_REGISTRO_ABIERTO=true/false.
- Respaldo automatico diario en la base (ultimas 3 copias) y descarga
  completa en Configuracion > Respaldo de datos.
- /api/salud publico solo dice ok y version; el detalle pide sesion
  admin en /api/admin/salud.
- Las fotos no se guardan en el HTML ni en el estado: suben a la tabla
  vigia_fotos de PostgreSQL y en las apps queda solo su URL corta
  /api/fotos/... El scroll de Ajustes y de cada modal queda contenido:
  al llegar al final, la app de atras no se mueve.
