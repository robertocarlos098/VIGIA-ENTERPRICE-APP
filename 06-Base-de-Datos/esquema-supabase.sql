-- Esquema de VIGIA 4.12.85UI: espejo de las tablas e indices que el servidor crea solo al arrancar.
-- No borra nada. El bucket privado de fotos/documentos es vigia-archivos.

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

insert into storage.buckets (id, name, public)
values ('vigia-archivos', 'vigia-archivos', false)
on conflict (id) do nothing;
