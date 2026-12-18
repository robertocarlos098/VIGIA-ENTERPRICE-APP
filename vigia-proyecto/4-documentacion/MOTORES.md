# Motores integrados en VIGIA

| # | Motor | Dónde | Para qué |
|---|---|---|---|
| 1 | Turf.js | 1-frontend/vendor-src/medicion.js | Superficie y perímetro de cada área en el mapa |
| 2 | pdf-lib | 1-frontend/js/informe-pdf.js | Informe diario como PDF real ("Descargar PDF") |
| 3 | SheetJS | 1-frontend/js/excel.js | Exportar bitácora, almacén y cronograma a Excel |
| 4 | frappe-gantt | 1-frontend/js/gantt.js | Diagrama de Gantt del cronograma por obra |
| 5 | Fuse.js | 1-frontend/js/busqueda-difusa.js | Búsqueda con coincidencias aproximadas |
| 6 | Ajv | 2-backend/src/utilidades/esquema.js | Validación de la estructura de datos en el servidor |
| 7 | Nodemailer | 2-backend/src/servicios/correo.js | Envío de avisos de vencimiento por correo (apagado por defecto) |
| 8 | Base de datos (PostgreSQL o MySQL) | Pendiente | Requiere que elijas el motor |
| 9 | Nominatim | 1-frontend/js/direccion.js | Convierte una dirección en coordenadas |
| 10 | Dependabot | .github/dependabot.yml | Actualizaciones de seguridad de las librerías |

## Activar el correo (motor 7)

En el servidor, defina estas variables (sin ellas el correo queda apagado):

- SMTP_HOST, SMTP_PORT, SMTP_USUARIO, SMTP_CLAVE
- SMTP_REMITENTE, SMTP_DESTINATARIOS (separados por coma)

La ruta POST /api/avisos/correo envía el resumen de vencimientos de 7 días o menos. Responde 503 mientras no esté configurada.

## Regenerar las librerías del navegador

    npm install
    npm run build:vendor
