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

Descomprime el ZIP y sube su contenido a la raiz del repositorio, sin
carpeta dentro de carpeta y sin subir el ZIP como archivo. En la raiz
deben quedar package.json, render.yaml, 01-Backend y 02-Frontend.
El .gitignore excluye .env, node_modules y datos locales. No subas
ninguna clave real.

## 3. Render

Si el repositorio ya esta conectado a tu servicio vigia, no crees otro
servicio ni otro Blueprint: haz Commit changes en GitHub y Render
desplegara la nueva version. Las variables que ya tienes en Environment
se quedan como estan; no las borres.

Solo para una instalacion nueva: New > Blueprint, conecta el
repositorio y completa DATABASE_URL, SUPABASE_URL, SUPABASE_ANON_KEY y
ADMIN_PASSWORD con una contrasena tuya. ADMIN_USER viene como admin y
ADMIN_SESSION_SECRET lo genera Render.

Al terminar el despliegue abre https://tu-servicio.onrender.com/api/salud
y verifica: ok true, baseDatos postgres, supabaseConfigurado true y
adminConfigurado true.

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

- La publica es la VIGIA real con wallpapers y clima; en GitHub lleva su
  inicio de sesion de clientes. La copia abierta sin login es solo para
  verificacion local y no se sube.
- Las fotos quedan registradas en la privada con nombre y fecha; ver la
  imagen dentro requiere Supabase Storage, siguiente paso.
- Pagos todavia no: se conecta con las credenciales de tu cuenta.
- El plan gratis de Render duerme sin uso; el primer acceso tarda.
  Los datos no se pierden: viven en PostgreSQL de Supabase.
