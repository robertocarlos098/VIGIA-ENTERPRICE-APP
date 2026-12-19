# Auditoria VIGIA ADMIN 1.3.0 — API real

Fecha: 19 dic 2026. Prueba automatica: `node 06-Pruebas/prueba-comunicacion.js` -> OK.

## Funciona (probado)
- Login admin con usuario/contrasena, sesion firmada, cierre con revocacion, recuperar acceso.
- Publica -> admin: cliente, proyecto, fotos con imagen, evidencias, notas, incidencias, equipos, herramientas, almacen, bitacora y GPS.
- Admin -> publica: avance, nombre, zona, responsable, presupuesto y estado del proyecto.
- Admin crea proyecto, cliente, entrada de bitacora, inventario, equipo/herramienta y sube foto/documento (JPG/PNG/HEIC/PDF) por API real.
- Admin edita plan/estado/vencimiento del cliente y estado de documentos.
- Aprobar evidencia o bitacora en admin se refleja en la app publica; borrar tarea/documento tambien.
- Borrar proyecto venido de la publica archiva la obra del cliente.
- Reportes CSV e imprimir/PDF, notificaciones, busqueda, visor de fotos, GPS en mapa.
- Cada crear/editar/borrar del admin queda en Auditoria.
- Auto-actualizacion cada 45 s sin pisar formularios abiertos.
- Sin sesion: 401. Version vieja del cliente: 409 sin perder datos.

## No funciona todavia / limites reales
- Pagos: no hay PayPal ni tarjetas conectados; plan/estado/vencimiento se controlan a mano en Personal.
- Un solo usuario admin (ADMIN_USER/ADMIN_PASSWORD); sin roles para empleados.
- El HTML suelto no entra: la admin real vive en Render en /privada. La vista previa con datos de ejemplo NO se sube.
- Fotos/documentos se guardan en PostgreSQL (comprimidos); para cientos de clientes conviene Supabase Storage.
- Si DATABASE_URL o la clave de la base estan mal, Render no guarda nada: revisar /api/salud (version 1.3.0, baseDatos postgres).
- Correo de recuperacion no se envia: la clave se cambia en Render (ADMIN_PASSWORD).

## Subida a Render hoy
1. Subir este ZIP a GitHub (reemplazar archivos, sin carpetas duplicadas).
2. Render: Manual Deploy -> Deploy latest commit.
3. Abrir /api/salud y confirmar version 1.3.0.
4. Entrar a /privada con ADMIN_USER y ADMIN_PASSWORD.
5. Crear un proyecto de prueba en admin y una obra en la publica; verificar que ambas aparecen.
