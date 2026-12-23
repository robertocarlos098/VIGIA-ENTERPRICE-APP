-- VIGIA en Supabase. Ejecutar en Supabase > SQL Editor.
-- El backend tambien crea esto solo al arrancar; este archivo es el respaldo.
create table if not exists vigia_estados (
  usuario_id text primary key,
  email text not null default '',
  estado jsonb not null,
  version integer not null default 1,
  actualizado_en timestamptz not null default now()
);
create table if not exists vigia_estados_historial (
  id bigserial primary key,
  usuario_id text not null,
  email text not null default '',
  version integer not null default 0,
  estado jsonb not null,
  motivo text not null default 'antes-de-guardar',
  creado_en timestamptz not null default now()
);
create index if not exists vigia_estados_historial_usuario_idx
  on vigia_estados_historial (usuario_id, id desc);
create table if not exists vigia_acciones (
  id bigserial primary key,
  usuario_id text not null,
  email text not null default '',
  accion jsonb not null,
  creado_en timestamptz not null default now()
);
create table if not exists vigia_fotos (
  id text primary key,
  usuario_id text not null,
  obra_id text not null default '',
  nombre text not null default '',
  mime text not null default 'image/jpeg',
  datos bytea not null,
  bytes integer not null default 0,
  creado_en timestamptz not null default now(),
  storage_path text not null default ''
);
create table if not exists vigia_enlaces (
  id text primary key,
  token_hash text not null unique,
  usuario_id text not null,
  obra_id text not null,
  creado_en timestamptz not null default now(),
  expira_en timestamptz not null,
  revocado boolean not null default false,
  ultimo_uso timestamptz,
  nombre_cliente text not null default '',
  slug text not null default ''
);
alter table vigia_enlaces add column if not exists nombre_cliente text not null default '';
alter table vigia_enlaces add column if not exists slug text not null default '';
-- Presencia real del portal del cliente (IA viva 3.1.5.8.0F):
-- latido cada 30 s; viendo ahora = latido de los ultimos 90 segundos.
create table if not exists vigia_presencias (
  id text primary key,
  enlace_id text not null default '',
  usuario_id text not null,
  obra_id text not null default '',
  sesion_id text not null default '',
  estado text not null default 'activo',
  dueno_slug text not null default '',
  ruta text not null default '',
  idioma text not null default '',
  plataforma text not null default '',
  pantalla text not null default '',
  zona_horaria text not null default '',
  ip_hash text not null default '',
  user_agent text not null default '',
  creado_en timestamptz not null default now(),
  ultimo_latido timestamptz not null default now()
);
create index if not exists vigia_presencias_usuario_idx
  on vigia_presencias (usuario_id, ultimo_latido desc);
create index if not exists vigia_presencias_latido_idx
  on vigia_presencias (ultimo_latido desc);
create table if not exists nexgile_records (
  collection text not null,
  id text not null,
  value jsonb not null,
  origen text not null default 'privada',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);
create index if not exists vigia_acciones_usuario_idx on vigia_acciones (usuario_id, creado_en desc);
create index if not exists vigia_fotos_usuario_idx on vigia_fotos (usuario_id);
create index if not exists vigia_fotos_obra_idx on vigia_fotos (usuario_id, obra_id);
create index if not exists vigia_enlaces_usuario_idx on vigia_enlaces (usuario_id, obra_id);
create index if not exists vigia_estados_actualizado_idx on vigia_estados (actualizado_en desc);
create index if not exists nexgile_records_collection_idx on nexgile_records (collection);
-- Bucket privado de fotos y documentos: Storage > New bucket > vigia-archivos (privado).
-- El backend lo crea solo si SUPABASE_URL y la clave secreta estan en Render.

-- Politicas de base de datos: las tablas solo las toca el backend
-- (conexion directa y clave secreta). Sin politicas para anon ni
-- authenticated, nadie lee estas tablas desde el navegador.
alter table vigia_estados enable row level security;
alter table vigia_estados_historial enable row level security;
alter table vigia_acciones enable row level security;
alter table vigia_fotos enable row level security;
alter table vigia_enlaces enable row level security;
alter table vigia_presencias enable row level security;
alter table nexgile_records enable row level security;

-- Cola offline-first: deduplicar reintentos por eventId.
create index if not exists vigia_acciones_evento_idx
  on vigia_acciones (usuario_id, (accion->>'eventId'));

-- Cierre real: si alguna vez se creo una politica permisiva a mano,
-- se elimina, y anon/authenticated pierden todo acceso directo.
-- Solo el backend (conexion directa / clave secreta) toca estas tablas.
do $$
declare
  p record;
begin
  for p in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('vigia_estados','vigia_estados_historial','vigia_acciones',
        'vigia_fotos','vigia_enlaces','vigia_presencias','nexgile_records')
  loop
    execute format('drop policy if exists %I on %I.%I',
      p.policyname, p.schemaname, p.tablename);
  end loop;
end $$;
revoke all on vigia_estados, vigia_estados_historial, vigia_acciones,
  vigia_fotos, vigia_enlaces, vigia_presencias, nexgile_records
  from anon, authenticated;
