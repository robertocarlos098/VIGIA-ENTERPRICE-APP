# Guia para subir hoy: GitHub, Render y Supabase

## 1. Supabase

1. Crea el proyecto en Supabase.
2. En Settings > API copia Project URL y la clave anon o publishable.
   Esas son SUPABASE_URL y SUPABASE_ANON_KEY.
3. En Connect o Settings > Database copia la Connection string en modo
   Session del pooler y pon la clave de tu base donde dice
   [YOUR-PASSWORD]. Esa es DATABASE_URL.
4. En Authentication > Providers deja Email activado. Si quieres que el
   cliente entre de inmediato al registrarse, desactiva Confirm email;
   si lo dejas activo, el cliente confirma desde su correo.
5. Cuando Render te de la URL final, vuelve a Authentication > URL
   Configuration y pon esa URL como Site URL y tambien en Redirect URLs.

Opcional: si quieres entrar al admin con tu correo de Supabase, crea ese
usuario en Authentication > Users y agrega en Render la variable
ADMIN_EMAILS con ese correo. El acceso principal sigue siendo el usuario
admin con ADMIN_PASSWORD.

## 2. GitHub

Sube el contenido del ZIP como repositorio, sin carpeta dentro de
carpeta. El .gitignore excluye .env, node_modules y datos locales.
No subas ninguna clave real.

## 3. Render

1. New > Blueprint y conecta el repositorio. Render lee render.yaml.
2. Completa DATABASE_URL, SUPABASE_URL y SUPABASE_ANON_KEY.
3. ADMIN_USER viene como admin. ADMIN_PASSWORD y ADMIN_SESSION_SECRET
   se generan solos: copia ADMIN_PASSWORD desde Environment, porque es
   la contrasena de la pantalla VIGIA ADMIN. Si prefieres, cambiala por
   una tuya antes de entrar.
4. Deploy. Abre https://tu-servicio.onrender.com/api/salud y verifica:
   ok true, baseDatos postgres, supabaseConfigurado true y
   adminConfigurado true.

Si creas un Web Service manual en vez de Blueprint, usa Build Command
npm install, Start Command npm start, Health Check Path /api/salud y
crea las mismas variables de 04-Env/01-variables.md.

## 4. Prueba real completa

1. Abre / y registra o inicia sesion como cliente con Supabase.
2. Crea una obra con monto, avance y coordenadas y guardala.
3. Abre /privada. Aparece VIGIA ADMIN: usuario admin y la contrasena
   ADMIN_PASSWORD de Render. Si abres el HTML suelto tambien veras la
   pantalla, pero no podras entrar hasta abrirla desde Render.
4. En Clientes aparece el cliente; en Proyectos su obra; en Documentos
   sus evidencias y notas; en GPS su punto.
5. Cambia el avance en la privada y guarda.
6. Vuelve a la publica y recarga o usa Ajustes > Servidor > Cargar
   datos del servidor. La obra muestra el avance nuevo.

## Notas honestas

- La publica no fue modificada en esta entrega.
- Las fotos quedan registradas en la privada con nombre y fecha; ver la
  imagen dentro requiere Supabase Storage, siguiente paso.
- Pagos todavia no: se conecta con las credenciales de tu cuenta.
- El plan gratis de Render duerme sin uso; el primer acceso tarda.
  Los datos no se pierden: viven en PostgreSQL de Supabase.
