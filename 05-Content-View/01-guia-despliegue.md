# Guia para subir hoy: GitHub, Render y Supabase

## 1. Supabase

1. Crea el proyecto en Supabase.
2. En Settings > API copia Project URL y la clave anon o publishable.
   Esas son SUPABASE_URL y SUPABASE_ANON_KEY.
3. En Connect o Settings > Database copia la Connection string en modo
   Transaction del pooler (puerto 6543) y pon la clave de tu base donde dice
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
y verifica ok true y la version. El detalle de la base y la
configuracion ya no es publico: se ve dentro de VIGIA ADMIN >
Configuracion, donde debe decir la base PostgreSQL y su host pooler.

## 4. Prueba real completa

1. Abre / y registra o inicia sesion como cliente con Supabase.
2. Crea una obra con monto, avance y coordenadas y guardala. El cliente
   nuevo queda en Prueba gratuita por un mes.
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
- Las fotos se guardan en la tabla vigia_fotos de PostgreSQL, nunca en
  el HTML ni en el estado; en la privada se ven y se descargan por su
  URL corta. Para cientos de clientes con muchas fotos, el siguiente
  paso seria Supabase Storage.
- Cobro PayPal: pon las credenciales Live en Render, PAYPAL_MODE=live,
  crea el webhook de PayPal hacia /api/pagos/paypal/webhook y guarda su
  ID en PAYPAL_WEBHOOK_ID. Los precios se ponen en VIGIA ADMIN >
  Configuracion > Cobro con tarjeta y PayPal.
- Cada cliente nuevo tiene un solo mes gratis desde su primer ingreso.
  Al vencer no puede guardar cambios hasta renovar; sus obras no se
  borran. Para cerrar el registro de clientes nuevos pon
  VIGIA_REGISTRO_ABIERTO=false en Render.
- Respaldo automatico diario en la base (ultimas 3 copias). Descarga el
  respaldo completo una vez por semana desde Configuracion > Respaldo
  de datos y guardalo fuera de Render.
- El plan gratis de Render duerme sin uso; el primer acceso tarda.
  Los datos no se pierden: viven en PostgreSQL de Supabase.
