# Variables de entorno

Todas se configuran en Render > Environment. Ninguna clave secreta va en
el HTML, en GitHub ni en el frontend.

| Variable | Obligatoria | Para que |
| --- | --- | --- |
| DATABASE_URL | Si | PostgreSQL de Supabase donde viven obras, clientes y proyectos |
| SUPABASE_URL | Si | Proyecto Supabase de la sesion de clientes de VIGIA publica |
| SUPABASE_ANON_KEY | Si | Clave anon o publishable de Supabase; es publica por diseno |
| ADMIN_USER | Si | Usuario de la pantalla VIGIA ADMIN; en Render viene como admin |
| ADMIN_PASSWORD | Si | Contrasena que escribes en VIGIA ADMIN |
| ADMIN_SESSION_SECRET | Si | Firma interna de la sesion del admin; no se escribe en pantalla |
| ADMIN_EMAILS | No | Correos Supabase autorizados a entrar tambien al admin |
| CORS_ORIGINS | No | Solo si la publica se hospeda en otro dominio |

ADMIN_PASSWORD la escribes tu en Render > Environment y el proyecto no la
reemplaza al sincronizar. ADMIN_SESSION_SECRET puede generarlo Render; es
una firma interna y no se escribe en la pantalla de acceso.

DATABASE_URL sale de Supabase > Connect o Settings > Database, usando la
conexion Session del pooler. Si la clave de la base tiene caracteres
especiales, en la URL deben ir codificados.
