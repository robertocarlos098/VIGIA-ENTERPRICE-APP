-- VIGIA Mobile: usuarios de prueba (maximo 100) y datos por usuario.
-- Ejecutar una sola vez en Supabase > SQL Editor.
-- El backend entra con la llave de servicio; el navegador nunca toca
-- estas tablas directo (RLS activo y sin politicas publicas).

create table if not exists public.vigia_mobile_usuarios (
  id uuid primary key,
  nombre text not null default '',
  email text not null,
  salt text not null,
  clave_hash text not null,
  plan text not null default 'prueba',
  suspendido boolean not null default false,
  creado_en timestamptz not null default now()
);
create unique index if not exists vigia_mobile_usuarios_email_unico
  on public.vigia_mobile_usuarios (lower(email));

create table if not exists public.vigia_mobile_registros (
  id text primary key,
  usuario_id uuid not null references public.vigia_mobile_usuarios(id) on delete cascade,
  coleccion text not null,
  valor jsonb not null default '{}'::jsonb,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index if not exists vigia_mobile_registros_usuario_coleccion
  on public.vigia_mobile_registros (usuario_id, coleccion, creado_en);

alter table public.vigia_mobile_usuarios enable row level security;
alter table public.vigia_mobile_registros enable row level security;

-- Cupo duro de la prueba: ni por error entra el usuario 101.
-- Para subir el cupo en el lanzamiento, cambia el 100 aqui y en
-- la variable VIGIA_MOBILE_MAX_USUARIOS de Render.
create or replace function public.vigia_mobile_cupo()
returns trigger language plpgsql as $$
begin
  if (select count(*) from public.vigia_mobile_usuarios) >= 100 then
    raise exception 'VIGIA_MOBILE_CUPO: maximo 100 usuarios en prueba';
  end if;
  return new;
end $$;
drop trigger if exists vigia_mobile_cupo_trg on public.vigia_mobile_usuarios;
create trigger vigia_mobile_cupo_trg
  before insert on public.vigia_mobile_usuarios
  for each row execute function public.vigia_mobile_cupo();
