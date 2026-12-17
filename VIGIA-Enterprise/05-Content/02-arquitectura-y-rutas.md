# Arquitectura y rutas

Un solo servicio en Render sirve las dos apps y la API en el mismo dominio.
Asi se comunican sin claves en el navegador y sin CORS.

```text
Cliente en /publica/  --\
                          >-- API en 01-Backend --> Supabase PostgreSQL
Admin en /admin/      --/
```

## Rutas de la app publica

1. GET /api/salud: estado del servicio.
2. GET /api/sesion/estado: si ya existe alguna cuenta.
3. POST /api/sesion/primer-admin: crea el primer administrador, una sola vez.
4. POST /api/sesion: inicio de sesion. Devuelve token y cookie HttpOnly.
5. GET /api/sesion: sesion actual.
6. POST /api/sesion/salir: cierra y revoca la sesion.
7. GET /api/estado: estado guardado del usuario, con los proyectos que el
   admin le haya creado convertidos en obras.
8. PUT /api/estado: guarda el estado del usuario. Versionado con 409 si el
   servidor tiene una version mas reciente y el cliente envia X-Vigia-Version.
9. POST /api/accion: registra acciones para la auditoria del admin.

## Rutas del admin

1. POST /admin/actions con records.list, records.create, records.replace y
   records.delete sobre colecciones nexgile_*. Es el protocolo que la
   interfaz del admin ya usaba, ahora contra el backend real.
2. En nexgile_projects aparecen tambien las obras de los clientes.
3. En nexgile_audit aparecen tambien las acciones del area publica.
4. En nexgile_clients aparecen tambien las cuentas de cliente creadas.
5. Editar o borrar un registro que vino de la publica crea su copia o su
   marca de eliminado en el admin, sin tocar el estado del cliente.

## Rutas de gestion, solo administrador o API key de servicio

1. GET /api/usuarios y POST /api/usuarios: cuentas de clientes y admins.
2. GET /api/estados: resumen de estados guardados por usuario.
3. GET /api/contenido/resumen: conteos de contenido del sistema.

## Seguridad

1. Claves de usuario con scrypt y sal individual.
2. Token firmado con JWT_SECRET y cookie HttpOnly para el admin.
3. El admin exige sesion de administrador. Sin sesion, /admin/ envia a la
   pantalla de acceso de /publica/, que es donde se crea el primer admin.
4. Cada cliente solo lee y guarda su propio estado.
5. CORS cerrado por defecto. Solo se abren los origenes de CORS_ORIGIN.
6. Limite de intentos de inicio de sesion y limite de tamano de cuerpo.

## Crecimiento

El almacenamiento completo vive en una fila jsonb de Supabase. Para crecer a
tablas por modulo, el unico archivo a cambiar es
01-Backend/src/02-base-datos.js, porque el resto del backend habla con su
interfaz cargar, datos y guardar.
