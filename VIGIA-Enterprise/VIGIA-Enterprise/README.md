# VIGIA Enterprise

Area publica para clientes, area privada de administracion y API real de
comunicacion entre ambas, en un solo servicio listo para GitHub y Render.
Sin demo: sesiones reales, datos persistentes y puente de datos en los dos
sentidos.

## Estructura numerada

1. 01-Backend: servidor, API, seguridad, base de datos y puente entre apps.
2. 02-Frontend: 01-Publica, 02-Admin y 03-Compartido, cada app una sola vez.
3. 03-API-Keys: guia de claves. Ninguna clave real vive en el repositorio.
4. 04-Env: plantilla de variables de entorno.
5. 05-Content: SQL de Supabase, arquitectura, cambios minimos y despliegue.
6. 06-Pruebas: pruebas de integracion del flujo completo.

## Arranque local

```bash
npm test
npm start
```

Luego abrir http://localhost:3000/publica/ y crear el primer administrador.
El admin vive en http://localhost:3000/admin/ y usa esa misma sesion.

En local sin Supabase los datos quedan en 01-Backend/datos, carpeta que no
se sube a GitHub. En produccion se define Supabase en las variables de
entorno del backend, ver 05-Content/04-despliegue-github-render.md.

## Reglas del proyecto

1. Frontend y backend separados. El navegador nunca lleva secretos.
2. Configuracion centralizada en 01-Backend/src/01-configuracion.js.
3. Apariencia de ambas apps intacta. Cambios minimos documentados en
   05-Content/03-cambios-minimos-en-html.md.
4. Sin archivos ni codigo duplicado.
