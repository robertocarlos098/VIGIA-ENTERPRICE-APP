-- Ejecutar una sola vez en Supabase, en SQL Editor.
-- El backend guarda aqui usuarios, estados, registros del admin y auditoria.
-- La tabla queda cerrada al publico: solo entra la clave de servicio,
-- que vive unicamente en las variables de entorno del backend.

create table if not exists public.vigia_datos (
  id text primary key,
  datos jsonb not null default '{}'::jsonb,
  actualizado_en timestamptz not null default now()
);

alter table public.vigia_datos enable row level security;

-- Sin politicas publicas a proposito: anon y authenticated no leen ni escriben.
-- El backend usa la service role key, que trabaja por encima de RLS.
