# API Keys

Regla unica: ninguna clave secreta va en el frontend, en GitHub ni en este
repositorio. Las claves viven solo en las variables de entorno del backend,
en Render o en 04-Env/.env en local.

## Claves del sistema

1. JWT_SECRET: firma las sesiones. Render lo genera solo desde render.yaml.
2. SUPABASE_SERVICE_ROLE_KEY: acceso total a la base de datos. Solo backend.
   Nunca pegarla en la pantalla de Supabase del admin ni en ningun navegador.
3. VIGIA_API_KEY: opcional, para integraciones servidor a servidor.
   Se envia en la cabecera X-Vigia-Api-Key. Generar una larga y aleatoria.
4. SUPABASE anon key: no se usa en este proyecto. El navegador nunca habla
   directo con Supabase, siempre pasa por la API del backend.

## Si una clave se expone

1. Cambiarla en Render, en Environment.
2. Reiniciar el servicio.
3. Las sesiones firmadas con el JWT_SECRET anterior dejan de valer.
