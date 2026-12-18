# Despliegue

## 1. Subir a GitHub

```bash
git init
git add .
git commit -m "VIGIA 3.0.0"
git branch -M main
git remote add origin https://github.com/<usuario>/<repositorio>.git
git push -u origin main
```

Antes de subir, verifique que `.env` no aparezca en `git status`.

## 2. Crear el servicio en Render

Opción A (recomendada): Blueprint con `render.yaml`.
1. En Render: New, luego Blueprint.
2. Seleccione el repositorio.
3. Defina en el panel de Render: `ADMIN_USUARIO` y `ADMIN_CLAVE` (cuenta del administrador que se crea al arrancar), y `API_TOKEN` si usará integraciones. La plantilla no guarda estos valores.

Opción B: Web Service manual.
- Runtime: Node
- Build command: `npm ci --omit=dev`
- Start command: `npm start`
- Health check path: `/api/salud`
- Variables: `NODE_ENV=production`, `DATA_DIR=/var/data/vigia`, `ADMIN_USUARIO=<usuario>`, `ADMIN_CLAVE=<clave>`, `API_TOKEN=<clave>` (opcional)

## 3. Almacenamiento

Los datos se guardan en `DATA_DIR`. En Render, sin disco persistente, se pierden
al reiniciar o redesplegar. El `render.yaml` incluye un disco de 1 GB, que requiere
plan de pago.

## 4. Otras plataformas

Cualquier servicio que ejecute Node 18+ sirve: defina `PORT` (lo asigna la
plataforma), `DATA_DIR` hacia un almacenamiento persistente y `API_TOKEN`.

## 5. Verificación

- `GET /api/salud` debe responder `ok: true`.
- Abra la URL del servicio, configure la clave en Ajustes y pruebe guardar una obra.
