# Arquitectura

## Capas

1. Frontend (`1-frontend/`): archivos estáticos servidos por el backend.
   No contiene claves ni secretos.
2. Backend (`2-backend/`): API REST y servidor de archivos estáticos.
3. Configuración (`2-backend/src/config/index.js`): única lectura de
   variables de entorno. Valida tipos y rangos al iniciar.
4. Servicios (`2-backend/src/servicios/`): acceso a datos (estado y acciones).
5. Seguridad (`2-backend/src/seguridad/`): verificación de la clave de acceso.
6. Utilidades (`2-backend/src/utilidades/`): errores, respuestas HTTP y validación.

## API

| Método | Ruta | Clave | Descripción |
|---|---|---|---|
| GET | /api/salud | No | Estado del servicio |
| GET | /api/estado | No | Estado completo guardado |
| PUT | /api/estado | Sí, si está configurada | Reemplaza el estado (validado) |
| POST | /api/accion | Sí, si está configurada | Registra una acción (validada) |
| GET | /api/acciones?limite=N | No | Últimas acciones (1 a 500) |

La clave se envía en la cabecera `Authorization: Bearer <clave>`.
El frontend la toma de Ajustes del navegador del usuario, nunca del código.

## Datos

- `estado.json`: estado completo. Se escribe de forma atómica.
- `acciones.jsonl`: una línea por acción.
- La carpeta se define con `DATA_DIR`.

## Frontend

- `index.html`: estructura de la interfaz.
- `css/app.css`: estilos.
- `js/app.js`: lógica de obras, bitácora, sesiones, lugares, áreas y ajustes.
- `js/motor.js`: observa los botones, sincroniza con la API y audita conexiones.

## Pendiente para la siguiente etapa

- Dividir `js/app.js` en módulos (obras, bitácora, mapa, ajustes) con
  `import`/`export`. Hoy el archivo está organizado en secciones, pero es un solo bloque.
- Iconos de la interfaz: están escritos dentro del HTML y del JavaScript.
  Su reemplazo cambia la apariencia y requiere autorización.
- Autenticación de usuarios: hoy existe una sola clave de acceso compartida.
