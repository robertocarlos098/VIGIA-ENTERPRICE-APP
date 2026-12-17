# Contrato de la API de VIGIA

Este documento es la especificación que el backend debe cumplir para que el frontend
(1-frontend) se comunique con él. El backend lo implementa el equipo del servidor (2-backend).

## Principios

- El frontend nunca contiene claves, contraseñas ni secretos.
- La dirección del servidor se configura en el frontend (Ajustes, Servidor), no en el código.
- Todas las respuestas son JSON. Los errores tienen la forma `{ "error": "mensaje legible" }`.
- Los códigos HTTP usados son: 200, 201, 400 (datos inválidos), 401 (no autenticado),
  403 (sin permiso), 404, 409 (conflicto: registro protegido o cadena de firmas alterada),
  503 (servicio no configurado).

## Autenticación

- Inicio de sesión con usuarios: `POST /api/sesion` con `{ "usuario", "clave" }`. Devuelve un
  token de sesión de 12 horas (`{ token, expira, usuario, nombre, rol }`). Cinco intentos
  fallidos bloquean al usuario 15 minutos (respuesta 429).
- Cada petición de datos lleva `Authorization: Bearer <token>`.
- Roles: `admin` (todo), `residente` (leer y modificar), `supervisor` y `cliente` (leer;
  el cliente no puede modificar datos y responde 403).
- Primer uso: si no hay usuarios, `POST /api/sesion/primer-admin` crea el administrador.
  También puede crearse al arrancar con las variables `ADMIN_USUARIO` y `ADMIN_CLAVE`.
- `GET /api/sesion` devuelve el usuario actual; `POST /api/sesion/salir` cierra la sesión.
- Administración: `GET` y `POST /api/usuarios` (solo administrador).
- La clave de máquina (`API_TOKEN`) sigue aceptándose para integraciones.
- Las contraseñas se guardan cifradas con scrypt. Las sesiones viven en memoria: al reiniciar el
  servidor hay que volver a iniciar sesión.

## Rutas existentes (se mantienen)

| Método | Ruta | Descripción |
|---|---|---|
| GET | /api/salud | Estado del servicio. Sin autenticación. |
| GET | /api/estado | Devuelve el estado completo: `{ "estado": {...} }`. Requiere sesión. |
| PUT | /api/estado | Reemplaza el estado. Rechaza con 409 si una entrada firmada fue alterada. |
| POST | /api/accion | Registra una acción en el historial del servidor. |
| GET | /api/acciones?limite=N | Lista las últimas acciones (1 a 500). Requiere sesión. |
| POST | /api/avisos/correo | Envía el resumen de vencimientos. Responde 503 si el correo no está configurado. |

## Panel admin (`/admin/`)

- El panel administrador se sirve en `/admin/` y solo abre con sesión de administrador. Sin sesión,
  el servidor redirige a la pantalla de inicio.
- La sesión llega al panel por la cookie `vigia_sesion` (HttpOnly, SameSite=Strict), que el servidor
  entrega al iniciar sesión. El panel no necesita código de autenticación.
- El panel guarda sus datos con `POST /admin/actions` y el cuerpo `{ "action", "args" }`:
  - `records.list` con `{ collection }` devuelve `{ data: { records: [{ id, value }] } }`.
  - `records.create` con `{ collection, value }` devuelve `{ data: { id } }`.
  - `records.replace` con `{ collection, id, value }` devuelve `{ data: { ok: true } }`.
  - `records.delete` con `{ collection, id }` devuelve `{ data: { ok: true } }`.
- Solo el administrador puede usar estas operaciones. El nombre de la colección debe tener entre 3 y 61
  letras minúsculas, números o guiones bajos. Los registros se guardan en `datos/registros.json`.

## Reglas que el servidor debe respetar

1. Las entradas de bitácora no se modifican ni se eliminan. Un cambio sobre una entrada guardada responde 409.
2. Cada entrada firmada debe encadenarse a la anterior (`hashAnterior`). El servidor recalcula el SHA-256 de cada entrada y rechaza cualquier diferencia.
3. Las obras archivadas no se eliminan hasta que el usuario lo confirme de forma explícita.
4. Los datos de ejemplo no se crean automáticamente. La primera carga de una base vacía devuelve un estado vacío.

## Propuesta de base de datos (PostgreSQL)

Tablas principales. Los campos JSON se usan donde la estructura del frontend cambia con frecuencia.

- `obras` (id text primary key, codigo, nombre, zona, coordenadas, responsable, monto, avance, archivada boolean, creada_en timestamptz, datos jsonb)
- `bitacora` (id text primary key, obra_id text references obras, fecha timestamptz, tipo, clase, actividad text, responsable, estado, refiere text, hash text, hash_anterior text, creada_en timestamptz)
  - Sin UPDATE ni DELETE desde la aplicación. Se protege con permisos de base de datos.
- `fotos` (id, obra_id, nombre, datos bytea o referencia a almacenamiento de archivos)
- `incidencias`, `asistencia`, `partidas_presupuesto`, `gastos`, `ensayos` (una tabla por módulo, con `obra_id` y campos del frontend)
- `lugares` (id, tipo, nombre)
- `acciones` (id, fecha, descripcion) para el historial del servidor
- `usuarios` (id, nombre, correo, cargo, rol, clave_hash) cuando se implemente el inicio de sesión

Índices recomendados: `bitacora(obra_id, fecha)`, `obras(archivada)`, `asistencia(obra_id, fecha)`.

## Migración desde el estado actual

El frontend guarda hoy un único documento JSON (`/api/estado`). La primera versión de la base de
datos puede guardar ese documento en una tabla `estado` (id, datos jsonb, version, actualizado_en),
y las tablas separadas se introducen después. Así la aplicación no necesita cambios para migrar.
