# Despliegue en GitHub y Render

## 1. Base de datos en Supabase

1. Crear el proyecto en Supabase.
2. En SQL Editor, ejecutar 05-Content/01-base-datos-supabase.sql.
3. Copiar la URL del proyecto y la service role key. Van solo en Render.

## 2. GitHub

1. Crear el repositorio y subir esta carpeta completa.
2. Confirmar que no sube ningun .env real. El .gitignore ya lo bloquea.

## 3. Render

1. New, Blueprint, conectar el repositorio. Render lee render.yaml.
2. En Environment, completar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.
3. VIGIA_API_KEY es opcional, solo para integraciones.
4. CORS_ORIGIN se deja vacio mientras todo viva en el mismo dominio.
5. Desplegar y abrir /api/salud. Debe responder ok true y
   almacenamiento supabase.

## 4. Primer uso

1. Abrir /publica/ y crear el primer administrador.
2. Abrir /admin/ en el mismo navegador. Entra con esa sesion.
3. Crear las cuentas de clientes con POST /api/usuarios usando la sesion
   del administrador, o desde una integracion con VIGIA_API_KEY.
4. Cada cliente entra en /publica/ con su cuenta. Sus obras aparecen en el
   admin como proyectos, y los proyectos que el admin le cree con su
   usuario o nombre en el campo cliente aparecen en su area publica.

## 5. Otras plataformas

El backend es Node sin dependencias. En cualquier plataforma: definir las
mismas variables de entorno y arrancar con npm start.
