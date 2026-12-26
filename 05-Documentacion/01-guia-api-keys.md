# API Keys: donde va cada clave

Regla unica: ninguna clave secreta va en GitHub, en el HTML ni en el
frontend. Todas viven en Render > Environment (o el panel equivalente de
Railway, Fly.io, un VPS, etc.). En este repositorio solo estan los nombres,
en .env.example.

| Clave | De donde sale | Donde se pone |
| --- | --- | --- |
| DATABASE_URL | Supabase > Connect, Transaction pooler (puerto 6543) | Render > Environment |
| SUPABASE_URL | Supabase > Settings > API | Render > Environment |
| SUPABASE_ANON_KEY | Supabase > Settings > API, clave anon/publishable | Render > Environment |
| ADMIN_PASSWORD | La eliges tu | Render > Environment |
| ADMIN_SESSION_SECRET | Lo genera Render, o una frase larga tuya | Render > Environment |
| PAYPAL_CLIENT_ID | developer.paypal.com, tu app | Render > Environment |
| PAYPAL_CLIENT_SECRET | developer.paypal.com, tu app | Render > Environment |
| PAYPAL_WEBHOOK_ID | PayPal, webhook a /api/pagos/paypal/webhook | Render > Environment |

La clave anon de Supabase es publica por diseno: el backend la inyecta en
la configuracion de la publica y la seguridad real la ponen las sesiones y
el servidor. Aun asi se configura en Render, no se escribe en el codigo.

Para trabajar local: copia .env.example como .env en la raiz, completa los
valores y no lo subas; .gitignore ya lo excluye.

## PayPal paso a paso

1. Entra a developer.paypal.com con tu cuenta PayPal de negocio y crea una
   app en "Apps & Credentials". Primero en Sandbox para probar; para cobrar
   de verdad usa la pestaña Live de la misma app.
2. Copia el Client ID y el Secret de ese modo a Render > Environment como
   PAYPAL_CLIENT_ID y PAYPAL_CLIENT_SECRET. PAYPAL_MODE debe decir sandbox
   si las llaves son de Sandbox, y live si son de Live. Llaves de un modo
   con PAYPAL_MODE del otro no funcionan.
3. Crea el webhook de la app hacia
   https://TU-DOMINIO.onrender.com/api/pagos/paypal/webhook y pon su ID en
   PAYPAL_WEBHOOK_ID.
4. Guarda en Render y espera el despliegue. En VIGIA ADMIN > Configuracion
   debe decir que PayPal esta configurado; pon precios y guarda.


## Seguridad de la pasarela

La pasarela basica es tarjeta y PayPal, desplegada en Ajustes > Planes y
pagos y controlada desde VIGIA ADMIN > Configuracion. No se escriben ni se
muestran cuentas bancarias, numeros de cuenta ni cedula/RNC en la app
publica.
