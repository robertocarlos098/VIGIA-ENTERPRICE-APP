# VIGIA con Supabase

Todo se guarda en Supabase. El aparato solo guarda una copia ligera sin fotos
para abrir rapido; la verdad vive en el servidor.

## Que guarda cada parte
- vigia_estados: obras, bitacora, lugares y cuenta de cada usuario (JSONB).
- Bucket vigia-archivos (Storage, privado): fotos y PDF de las obras.
- vigia_fotos: registro de cada foto; si Storage falla, el binario queda aqui.
- vigia_enlaces: link automatico y enlaces del cliente, solo el hash.
- vigia_acciones: auditoria de acciones.
- nexgile_records: area privada, pagos, planes y respaldos.

## Variables en Render > Environment
- DATABASE_URL: Supabase > Connect > Transaction pooler (puerto 6543).
- SUPABASE_URL: https://TU-PROYECTO.supabase.co
- SUPABASE_SERVICE_ROLE_KEY: clave secreta, solo en Render, nunca en GitHub.
- SUPABASE_ANON_KEY: clave publica del proyecto.
- SUPABASE_STORAGE_BUCKET: vigia-archivos

## Verificar que esta conectado
Abre /api/salud en tu dominio. Debe decir baseDatos postgres y storage true.
Si dice local o storage false, falta una variable en Render.

## Fases siguientes
1. Separar obras y bitacora en tablas propias: sincronizar solo el cambio,
   no el estado completo. Esto quita el freeze cuando hay muchas obras.
2. Firma de bitacora y documentos directo a Storage.
3. Realtime: el cliente ve el avance sin recargar.
