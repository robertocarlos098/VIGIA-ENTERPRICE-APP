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
  ultimo_uso timestamptz
);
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
alter table nexgile_records enable row level security;
