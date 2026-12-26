# Auditoria de red entre las tres apps - VIGIA 4.12.81UI

Fecha: 26/12/2026. Revision real del codigo y pruebas en servidor local.

## Conectado y probado

- Ingeniero -> servidor: estado de obras (GET/PUT /api/estado), acciones,
  fotos y archivos, enlaces de cliente (crear, listar, revocar), presencia,
  anuncios, IA, GPS, motor de calculo, registro y pagos (config y enlace externo).
- Admin -> servidor: login, sesion, acciones por coleccion, usuarios, presencia,
  enlaces y revocacion, historial y restauracion, respaldo, salud,
  estado de comunicacion, IA y resolucion de transferencias.
- Cliente -> servidor: portal por token (obra, fotos, bitacora, documentos,
  cronograma, indicadores, actualizaciones, clima e IA), presencia e IA.
- Admin -> ingeniero y cliente: anuncios con aviso en vivo (SSE /api/eventos)
  mas refresco cada 30 s. Probado: crear anuncio en admin llega al publico
  y el evento SSE se recibe al momento.
- Ingeniero -> admin: cada guardado de estado sincroniza cliente, proyectos,
  documentos, tareas y GPS a las colecciones del admin.
- Admin -> ingeniero: editar un proyecto venido de la publica actualiza la
  obra del ingeniero (nombre, avance, presupuesto, responsable, zona, estado,
  fechas, penalidad y coordenadas). Borrarlo la archiva.
- Pagos: salida a PayPal externo con aviso IPN verificado que activa el plan;
  enlace de tarjeta pegado en el panel admin.
- Base de datos: las 7 tablas que usa el servidor estan en
  06-Base-de-Datos/esquema-supabase.sql y el bucket vigia-archivos tambien.
- Variables: render.yaml trae todas las necesarias para produccion.

## Cabos sueltos (no bloquean el lanzamiento)

1. Pago por transferencia: agregado en 4.12.81UI el boton Reportar
   transferencia en Ajustes > Planes y pagos (banco y referencia).
   Queda Pendiente y el admin lo aprueba en Pagos recibidos.
2. PayPal dentro de la app (crear orden y capturar): el servidor lo tiene,
   pero ninguna app lo llama; el flujo en uso es el enlace externo con IPN.
3. Tarjeta con enlace externo (ej. Stripe): el pago no se confirma solo;
   el plan se activa a mano desde el admin. Con PayPal si se activa solo.
4. Tiempo real: solo los anuncios empujan en vivo. Lo demas refresca solo:
   cliente cada 45 s, admin cada 45 s, ingeniero anuncios cada 30 s.
5. Sin notificaciones push al telefono: los avisos llegan con la app abierta
   (campana y anuncios). Push requiere un servicio extra.
6. El cliente no puede escribir mensajes al ingeniero desde su portal:
   solo ve, y su presencia e IA si viajan al servidor.

## Antes de lanzar, fuera del codigo

- En Render: DATABASE_URL, SUPABASE_URL, SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY, ADMIN_PASSWORD y ADMIN_EMAILS con valores reales.
- En Supabase: correr esquema-supabase.sql y confirmar el bucket vigia-archivos.
- En Supabase Auth: URL del sitio y redireccion a https://vigia-sio1.onrender.com
  para el login con Google.
- En el panel admin: correo PayPal receptor y precios de planes, si se va a cobrar.
