# Auditoria VIGIA 1.5.2: API y canales de comunicacion

Fecha: 19 dic 2026. Pruebas automaticas: `npm test` (comunicacion,
lanzamiento y estabilidad con 70 ingenieros en paralelo) -> OK.

## Corregido en 1.5.2

- Scroll de Ajustes: al llegar al final del panel, el gesto ya no se pasa
  a la app de atras. La pagina completa queda quieta y solo se mueve el
  modal abierto (overscroll contain + bloqueo de html y body). Aplica a
  todos los modales de la publica y a la privada.
- Fotos fuera del HTML y del estado: cada foto nueva sube sola a
  `POST /api/fotos` y en el estado/documento queda solo su URL corta
  `/api/fotos/...`. El binario vive en la tabla `vigia_fotos` de
  PostgreSQL. Si un cliente viejo manda el estado con la foto en base64,
  el servidor la extrae antes de guardar: ninguna foto queda dentro del
  JSON del estado ni del documento del admin.
- Concurrencia 20-70 ingenieros: pool de PostgreSQL configurable
  (`DB_POOL_MAX`, 12 por defecto), documentos/tareas de la sincronizacion
  en lotes paralelos con limite, limpieza de registros borrados solo del
  usuario que sincroniza (indice por usuario, sin listar miles de
  registros de otros), conteos de comunicacion con COUNT en la base,
  busqueda de orden PayPal directa y listas del admin hasta 20000.
- El respaldo completo ahora incluye las fotos separadas.
- Iconos duplicados `icon-192_1.png` / `icon-512_1.png` eliminados y
  service worker renovado para no servir la version anterior.

## Canales revisados

| Canal | Ruta | Estado |
| --- | --- | --- |
| Salud publica | GET /api/salud | OK, solo ok y version |
| Configuracion publica | GET /03-Compartido/01-configuracion.js | OK, sin secretos |
| Sesion cliente | Token Supabase validado en servidor | OK, 401 sin sesion |
| Estado cliente | GET/PUT /api/estado con version | OK, 409 si hay conflicto, 402 si vencio |
| Fotos | POST /api/fotos, GET /api/fotos/<id> | OK, idempotente, cache inmutable |
| Acciones cliente | POST /api/accion | OK, queda en auditoria |
| Login admin | POST /api/admin/login, sesion, cerrar, recuperar | OK, revocacion en servidor |
| Datos admin | POST /api/admin/acciones records.* | OK, colecciones protegidas |
| Comunicacion | GET /api/admin/estado-comunicacion | OK, conteos directos |
| Respaldo | GET/POST /api/admin/respaldo(s) | OK, incluye fotos |
| Pagos | /api/pagos/config, crear-orden, capturar, webhook | OK con credenciales PayPal en Render |
| Publica -> privada | cliente, proyecto, GPS, documentos, tareas | OK probado |
| Privada -> publica | avance, presupuesto, zona, responsable, estado, documentos/tareas nuevos | OK probado |

## Limites honestos

- 70 ingenieros pueden iniciar sesion y trabajar a la vez; el cuello de
  botella real es el plan: Render gratis duerme sin uso y el primer
  acceso tarda. Para uso diario de 20-70 personas conviene un plan pago
  de Render y revisar el tamano de la base de Supabase, porque las fotos
  viven en PostgreSQL. Para cientos de clientes con muchas fotos, el
  siguiente paso es Supabase Storage.
- Un solo usuario admin (ADMIN_USER/ADMIN_PASSWORD), sin roles.
- La URL de una foto es una clave larga firmada: quien la tenga puede
  ver esa foto. No se puede adivinar desde el id de la foto, pero no la
  compartas fuera de la obra.
- Correo de recuperacion admin no se envia: la clave se cambia en
  Render (ADMIN_PASSWORD).

## Subida a Render

1. Subir este ZIP a GitHub reemplazando archivos, sin carpetas duplicadas.
2. Render despliega solo; si no, Manual Deploy -> Deploy latest commit.
3. Abrir /api/salud y confirmar version 1.5.2.
4. Entrar a / y a /privada; crear una obra con foto y verificar que en
   Documentos del admin la foto se ve y se descarga.

## Actualizacion 2.4.0: suavidad premium y cierres en GPS

- Scroll suave nativo con inercia en pagina, modales y listas; el gesto
  no se encadena al fondo (overscroll contain) y la barra no salta de
  ancho. Sin secuestrar la rueda ni el tacto: el navegador manda.
- Entradas cortas de paneles y modales solo con transform/opacity;
  se apagan solas si el equipo pide reducir movimiento.
- GPS: si una obra tiene registrado un Cierre de calle Activo, se pinta
  una barrera animada roja junto a su pin y, si la obra tiene area
  marcada, el borde del area fluye en rojo. Programado se pinta ambar
  mas lento. Retirado no se pinta. Sin cierre registrado no hay
  animacion: no se inventa ninguna calle cerrada.
- La calle escrita por el usuario se escapa antes de mostrarse y el
  area animada no bloquea los toques del mapa. Tocar la barrera lleva
  a la tarjeta de la obra.
- Service worker v17 para no servir la version anterior.

## 4.12.81UI: aislamiento por usuario, Supabase y notificaciones

- Prueba con dos ingenieros: el estado, las obras, las fotos y los
  enlaces de cada uno quedan separados por usuario; ni con el mismo id
  de obra se cruzan en el admin.
- Enlaces de cliente probados: por obra, por cliente, todas y
  automatico (solo obras sin cliente). Un usuario no puede revocar ni
  crear enlaces de la cuenta de otro (404).
- Foto con enlace de otra obra: 410. La foto solo abre con su id
  imposible de adivinar o con el enlace de su obra.
- Todo archivo en base64 dentro del estado (fotos, adjuntos, firma,
  logo del informe en preferencias) sube a Supabase antes de
  sincronizar y la copia local guarda solo la URL corta.
- Notificacion real desde el admin: anuncio activo llega a
  /api/anuncios y el evento en vivo (SSE) avisa a la campana; el
  anuncio pausado no sale.
- Credenciales: correo y contrasena contra Supabase Auth; el servidor
  valida el token en cada peticion y el admin rechaza clave mala (401).

## 4.12.81UI: acabado premium

- Capa CSS premium en ingenieros, cliente y admin: letras contenidas,
  botones de 36px (32px los pequenos), login de 336px con campos de
  44px y boton de 42px, numeros de tarjeta de 22px.
- Solo presentacion: no se tocaron funciones, logo ni ribbon.
- Verificado en navegador movil: panel 336px, boton principal 42px,
  barra de estado 38px, sin errores de pagina.

## 4.12.81UI: cliente nuevo de indicadores unido

- Se quito el HTML viejo del cliente y se puso el nuevo con panel
  compacto: presupuesto contra gastado, gastos por categoria (dona),
  curva de avance programado contra real y barras semanales.
- Conexion real: el servidor entrega finanzas y gastos en
  /api/cliente desde las partidas del presupuesto y los gastos por
  empleados que el ingeniero agrega en VIGIA; sin valores, el portal
  dice sin datos, no inventa.
- Admin sigue llegando por /api/anuncios a la campana del cliente y
  de ingenieros. Capa premium conservada sin pisar los indicadores.
