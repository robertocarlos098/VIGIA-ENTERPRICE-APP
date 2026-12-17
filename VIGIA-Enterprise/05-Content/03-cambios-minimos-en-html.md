# Cambios minimos en los HTML originales

No se reemplazo ningun proyecto ni se cambio la apariencia. Cada HTML
original esta una sola vez en el proyecto, con estos unicos ajustes:

## 02-Frontend/01-Publica/index.html

1. Una linea antes de cerrar head que carga la configuracion compartida:
   03-Compartido/01-configuracion.js, donde apiUrl queda vacio porque la
   API vive en el mismo dominio.

## 02-Frontend/02-Admin/index.html

1. Una linea antes de cerrar head que carga el puente de sesion:
   03-Compartido/02-admin-sesion.js. Adjunta el token a las llamadas de
   datos y exige sesion de administrador.
2. Se retiro la API key falsa y el dominio falso que venian por defecto en
   Ajustes, apiBase y apiKey quedan vacios. Ninguna clave va en el frontend.
3. El enlace publico de proyecto ahora usa el dominio real del despliegue
   y la ruta /publica/, en vez del dominio de ejemplo.

Todo lo demas, modulos, pantallas, motores y funciones, queda como estaba.
