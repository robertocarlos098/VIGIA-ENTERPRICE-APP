# VIGIA: control legal de obra

Aplicación para llevar obras, bitácora legal firmada, incidencias, asistencia, presupuesto,
ensayos de calidad, planos, visitas de supervisión, clima, valuaciones, subcontratistas y modelos IFC.

## Estructura

- `1-frontend/`: la aplicación web (HTML, CSS, JavaScript y librerías locales).
- `2-backend/`: el servidor Node.js que guarda los datos, controla los usuarios y las sesiones.
- `3-pruebas/`: pruebas automáticas y datos de prueba.
- `4-documentacion/`: manual de usuario, arquitectura, despliegue, contrato de la API y colección de Postman.

## Ejecutar en su computadora

    npm ci
    PORT=3000 npm start

Abra http://localhost:3000 en el navegador. La primera vez, cree la cuenta del administrador.

## Panel admin

El panel administrador está en http://localhost:3000/admin/ y solo abre con sesión de administrador.

## Pruebas

    npm test

## Publicar en Render

1. Suba el repositorio a GitHub (la carpeta `node_modules` y `datos/` no se suben).
2. En Render, cree un servicio web desde el repositorio. Render lee `render.yaml`.
3. En el panel de Render, configure `ADMIN_USUARIO` y `ADMIN_CLAVE` para crear la cuenta del
   administrador al arrancar, y `API_TOKEN` si usará integraciones.
4. El disco persistente (`/var/data`) requiere un plan de pago en Render. Sin él, los datos se pierden
   al reiniciar.

Consulte `4-documentacion/DESPLIEGUE.md` para el detalle.

## Seguridad

- Ninguna clave ni contraseña va en el código. Las variables sensibles se configuran en Render.
- Las contraseñas se guardan cifradas (scrypt). Las sesiones duran 12 horas.
- Antes de publicar, la política de privacidad (`4-documentacion/POLITICA-PRIVACIDAD.md`) debe ser
  revisada por un abogado.
