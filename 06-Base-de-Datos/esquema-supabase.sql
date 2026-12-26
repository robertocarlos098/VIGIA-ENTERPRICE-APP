-- VIGIA / Nexgile ConstructIQ - esquema-supabase.sql
-- Ejecutar en Supabase > SQL Editor.
-- Proyecto: https://oqsnuxcyoxohhfugqhyi.supabase.co
--
-- Este es el mismo esquema que el backend crea al arrancar con
-- DATABASE_URL. Se puede ejecutar mas de una vez: crea solo lo que
-- falta, no borra tablas ni datos existentes.
--
-- Tablas:
--   vigia_estados            estado completo de cada usuario (JSONB)
--   vigia_estados_historial  versiones anteriores para restaurar
--   vigia_acciones           auditoria de acciones
--   nexgile_records          area privada: proyectos, pagos, planes,
--                            respaldos y demas colecciones nexgile_*
--   vigia_fotos              registro de fotos/PDF; binario de respaldo
--   vigia_enlaces            enlaces del cliente, solo el hash
--   vigia_presencias         presencia en el portal del cliente
--
-- Seguridad: RLS activo y sin politicas publicas. anon y authenticated
-- no leen ni escriben estas tablas. Entra solo el backend con
-- DATABASE_URL / service_role desde Render; ninguna clave secreta va
-- en el HTML ni en GitHub.

CREATE TABLE IF NOT EXISTS vigia_estados (
  usuario_id TEXT PRIMARY KEY,
  email TEXT NOT NULL DEFAULT '',
  estado JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS vigia_estados_historial (
  id BIGSERIAL PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 0,
  estado JSONB NOT NULL,
  motivo TEXT NOT NULL DEFAULT 'antes-de-guardar',
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vigia_estados_historial_usuario_idx
  ON vigia_estados_historial (usuario_id, id DESC);
CREATE TABLE IF NOT EXISTS vigia_acciones (
  id BIGSERIAL PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  accion JSONB NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS nexgile_records (
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  value JSONB NOT NULL,
  origen TEXT NOT NULL DEFAULT 'privada',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection, id)
);
CREATE INDEX IF NOT EXISTS vigia_acciones_evento_idx ON vigia_acciones (usuario_id, (accion->>'eventId'));
CREATE INDEX IF NOT EXISTS nexgile_records_collection_idx ON nexgile_records (collection);
CREATE INDEX IF NOT EXISTS nexgile_records_usuario_idx
  ON nexgile_records (collection, (value -> 'vigia' ->> 'usuarioId'));
CREATE TABLE IF NOT EXISTS vigia_fotos (
  id TEXT PRIMARY KEY,
  usuario_id TEXT NOT NULL,
  obra_id TEXT NOT NULL DEFAULT '',
  nombre TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT 'image/jpeg',
  datos BYTEA NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vigia_fotos_usuario_idx ON vigia_fotos (usuario_id);
ALTER TABLE vigia_fotos ADD COLUMN IF NOT EXISTS storage_path TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS vigia_enlaces (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  usuario_id TEXT NOT NULL,
  obra_id TEXT NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  expira_en TIMESTAMPTZ NOT NULL,
  revocado BOOLEAN NOT NULL DEFAULT false,
  ultimo_uso TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS vigia_enlaces_usuario_idx ON vigia_enlaces (usuario_id, obra_id);
ALTER TABLE vigia_enlaces ADD COLUMN IF NOT EXISTS nombre_cliente TEXT NOT NULL DEFAULT '';
ALTER TABLE vigia_enlaces ADD COLUMN IF NOT EXISTS slug TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS vigia_presencias (
  id TEXT PRIMARY KEY,
  enlace_id TEXT NOT NULL DEFAULT '',
  usuario_id TEXT NOT NULL,
  obra_id TEXT NOT NULL DEFAULT '',
  sesion_id TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'activo',
  dueno_slug TEXT NOT NULL DEFAULT '',
  ruta TEXT NOT NULL DEFAULT '',
  idioma TEXT NOT NULL DEFAULT '',
  plataforma TEXT NOT NULL DEFAULT '',
  pantalla TEXT NOT NULL DEFAULT '',
  zona_horaria TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  ultimo_latido TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vigia_presencias_usuario_idx
  ON vigia_presencias (usuario_id, ultimo_latido DESC);
CREATE INDEX IF NOT EXISTS vigia_presencias_latido_idx
  ON vigia_presencias (ultimo_latido DESC);
CREATE INDEX IF NOT EXISTS vigia_acciones_usuario_idx ON vigia_acciones (usuario_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS vigia_fotos_obra_idx ON vigia_fotos (usuario_id, obra_id);
CREATE INDEX IF NOT EXISTS vigia_estados_actualizado_idx ON vigia_estados (actualizado_en DESC);
ALTER TABLE vigia_estados ENABLE ROW LEVEL SECURITY;
ALTER TABLE vigia_estados_historial ENABLE ROW LEVEL SECURITY;
ALTER TABLE vigia_acciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE vigia_fotos ENABLE ROW LEVEL SECURITY;
ALTER TABLE vigia_enlaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE vigia_presencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE nexgile_records ENABLE ROW LEVEL SECURITY;

-- Sin acceso publico directo a las tablas.
revoke all on table
  public.vigia_estados,
  public.vigia_estados_historial,
  public.vigia_acciones,
  public.nexgile_records,
  public.vigia_fotos,
  public.vigia_enlaces,
  public.vigia_presencias
from anon, authenticated;

grant all on table
  public.vigia_estados,
  public.vigia_estados_historial,
  public.vigia_acciones,
  public.nexgile_records,
  public.vigia_fotos,
  public.vigia_enlaces,
  public.vigia_presencias
to service_role;

grant usage, select on sequence
  public.vigia_estados_historial_id_seq,
  public.vigia_acciones_id_seq
to service_role;

-- Bucket privado de fotos y PDF. El backend tambien lo asegura al
-- subir, con el mismo limite de 4 MB y los mismos formatos.
insert into storage.buckets
  (id, name, public, file_size_limit, allowed_mime_types)
values
  ('vigia-archivos', 'vigia-archivos', false, 4194304,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif',
         'application/pdf'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Verificacion: deben salir las 7 tablas y el bucket privado.
select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
    'vigia_estados', 'vigia_estados_historial', 'vigia_acciones',
    'nexgile_records', 'vigia_fotos', 'vigia_enlaces',
    'vigia_presencias')
order by table_name;

select id, public, file_size_limit
from storage.buckets
where id = 'vigia-archivos';
