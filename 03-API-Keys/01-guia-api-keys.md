# API Keys: donde va cada clave

Regla unica: ninguna clave secreta va en GitHub, en el HTML ni en el
frontend. Todas viven en Render > Environment (o el panel equivalente de
Railway, Fly.io, un VPS, etc.). En este repositorio solo estan los nombres,
en .env.example.

| Clave | De donde sale | Donde se pone |
| --- | --- | --- |
| DATABASE_URL | Supabase > Connect, Session pooler | Render > Environment |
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
