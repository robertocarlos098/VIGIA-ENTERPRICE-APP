# VIGIA 4.12.107UI: archivadas como Cronograma y gris iOS

- VIGIA ingenieros sube a 4.12.107UI: Obras archivadas a todo
  el ancho, ordenada como Cronograma, con obra, zona, codigo,
  avance, estado y acciones a la derecha.
- Tema oscuro gris iOS en toda la app y menus: fondo #1c1c1e,
  panel #242426, tarjeta #2c2c2e, boton y campo #3a3a3c.
  Tema claro igual.
- Admin y cliente sin tocar.

# VIGIA 4.12.106UI: GPS en tema claro como la foto

- VIGIA ingenieros sube a 4.12.106UI: en tema claro los
  controles del GPS quedan blancos con texto oscuro, menu
  blanco, iconos en circulo claro y estilo elegido en gris
  claro con marca roja, como la foto. Tema oscuro igual.
- Funcion vieja actualizada: el frente del mapa ya no
  repinta cada 900 ms siempre; repinta por eventos del mapa.
- Admin 4.12.105UI y cliente 4.12.103UI, sin tocar.

# VIGIA 4.12.105UI: políticas de vuelta

- VIGIA ingenieros sube a 4.12.105UI: Políticas de privacidad,
  seguridad y términos de uso de vuelta en Ajustes > Privacidad
  y seguridad, con botón pequeño. Botón de borrar datos pequeño.
- Sigue lo de la 104: Zoom y estilo del mapa al frente.
- Admin y cliente quedan en 4.12.103UI, sin tocar.

# VIGIA 4.12.104UI: botones del mapa al frente

- VIGIA ingenieros sube a 4.12.104UI: Zoom y estilo del mapa
  (Calles, Satelite, Relieve, Terreno y Nocturno) al frente del
  mapa, como la foto. Fuera el selector Estilo del mapa de Ajustes.
- Admin y cliente quedan en 4.12.103UI, sin tocar: mensajes y
  anuncios con vencimiento e indicadores del cliente siguen igual.
- Sin mobile: no va su HTML, ni /mobile, ni /movil, ni su API.

# VIGIA 4.12.103UI: VIGIA + cliente + admin (sin mobile)

- La app mobile salio del proyecto: sin su HTML, sin /mobile,
  sin /movil y sin su API. Solo quedan VIGIA, cliente y admin.
- Mensajes y anuncios con vencimiento programado en el admin
  (dias, 1 mes o sin vencimiento); al vencer dejan de salir
  solos. Los viejos sin vencimiento vencen al mes de creados.
- Menu de mensajes contenido, con scroll propio.
- El admin sigue el tema del equipo: claro u oscuro de la Mac.

# VIGIA 4.12.101UI

- Cronograma: la tabla de fechas y vencimientos queda completa, al mismo ancho que el diagrama de abajo.

## VIGIA 4.12.62UI

- Temas actualizados en pública, admin y cliente: claro #f2f2f7 y blanco, oscuro negro y grises #1c1c1e y #2c2c2e, según el dispositivo y al instante, menús y Dock incluidos.
- Dock y tamaño: quedan solo Tamaño y Aplicación, uno al lado del otro; fuera Ampliación. Aplicación con deslizador y botones Pequeño, Normal y Grande, zoom real guardado en el aparato.
- Ajustes y Perfil: las filas ya no se pintan con fondo claro al pasar el mouse, tocar o seleccionar.
- Sin sombra al presionar: ninguna función de los menús se pinta blanca o gris al pasar, presionar o seleccionar, ni en claro ni en oscuro.
- Link con icono: al compartir el link de instalar o el del cliente aparece la vista previa de VIGIA (og-vigia.png, 1200x630).
- Cada usuario ve solo sus obras: el estado se guarda por usuario en el servidor y en el aparato, y el link del cliente abre solo su obra.
- Aviso de actualización corregido: la comparación ya entiende el sufijo UI completo y el servidor lee la versión real del HTML público.
- Tema claro/oscuro siempre según el dispositivo, sin selector en Ajustes (pública, admin y cliente).

# Nexgile + VIGIA: dos apps comunicadas

Un solo backend sirve y comunica las dos aplicaciones sin mezclarlas:

- / area publica VIGIA. El cliente entra con su sesion de Supabase.
- /instalar misma area publica con la opcion Instalar VIGIA. Este es
  el link para compartir con clientes y poner en la pagina web.
- Registro de usuarios: POST /api/registro crea la cuenta confirmada
  en Supabase desde el backend (SUPABASE_SERVICE_ROLE_KEY) y devuelve
  la sesion. No depende del correo de confirmacion.
- Icono de app: la pala roja de 02-Frontend/03-Compartido/icon-192.png,
  icon-512.png e icon-maskable-512.png. Es el que se ve al instalar
  desde el navegador y en la pestana. El logo interno no cambia.
- /privada area privada Nexgile ConstructIQ. Primero aparece la sesion
  VIGIA ADMIN; el usuario y la contrasena se verifican en el servidor.
- Las dos apps tienen un solo boton visible Cerrar sesion en la barra
  superior. En la publica cierra la sesion de Supabase; en la privada
  borra el token del navegador y lo revoca en el servidor.
  La pantalla tambien se ve al abrir el HTML suelto, pero entrar solo
  funciona desde Render en /privada, donde vive el backend.
- Version actual: VIGIA 4.12.80UI. Al subir una version nueva a Render,
  la publica y el admin revisan /api/version al abrir, al volver a la
  app, al recuperar internet y cada 5 minutos. Si hay version mayor,
  aparece Hay una actualizacion de VIGIA con el boton Actualizar la
  app. Actualizar recarga sin cerrar sesion ni borrar datos.
- Menus con tema (4.12.62UI): el tema claro y el negro se
  aplican tambien a los menus de publica, admin y cliente, con
  la misma letra, colores y tamanos de menu. No se quita ni se
  mueve ningun menu ni funcion y los iconos quedan tal cual.
- HTML corregido (4.12.62UI): misma letra en codigo y estado,
  menu y conteo de fotos con icono, camara y Abrir obra.
- Tarjeta de obra (3.1.5.8.0M): codigo y estado pares con
  icono segun su funcion; camara y Abrir obra en letra pequena.
- Tema inmediato (3.1.5.8.0L): sin transiciones de color;
  oscuro a claro y claro a oscuro cambian normal, al instante.
- Filas fluidas (3.1.5.8.0K): codigo nuevo unico con variables
  nuevas, sin capas I/J encima; la fila no cambia con el cursor.
- Botones fluidos (3.1.5.8.0J): refuerzo visible de la I,
  misma altura exacta y fila abierta sin fondo.
- Botones fluidos (3.1.5.8.0I): codigo y estado alineados,
  estado del GPS segun el tema y sin sombra al pasar el
  cursor en publica, admin y cliente.
- Obra y perfil (3.1.5.8.0H): tres puntos pequenos y visibles,
  letras de la tarjeta como el resto y menus sin silueta negra
  al pasar el cursor en publica, admin y cliente.
- Tema gris premium (3.1.5.8.0G): solo tema, sin quitar funciones.
  Oscuro gris muy oscuro, claro con letras oscuras, botones del
  mapa segun el tema, sesion de obra premium con icono y botones
  coherentes, y acceso un poco mas pequeno.
- IA viva y portal del cliente (3.1.5.8.0F): la app publica NO cambia;
  solo se agregan funciones. El enlace del cliente puede llevar su
  nombre delante del codigo seguro (/cliente/nombre--CODIGO) y abre
  02-Frontend/04-Cliente: solo lectura, avance, fotos, bitacora,
  cronograma y documentos para bajar, sin montos y sin editar.
  La IA viva lee obra, bitacora, fotos y clima en vivo, aclara los
  puntos importantes y responde preguntas del cliente, del ingeniero
  (Ajustes > Link de mi cliente) y del admin (tarjeta IA viva).
  Presencia real: el portal late cada 30 s y el backend sabe quien
  esta viendo su obra ahora (latido de los ultimos 90 segundos).
- Parche final (3.1.5.8.0E): correcciones y funciones sin quitar ni
  sustituir variables existentes. Presupuesto y gastos, valuaciones,
  subcontratistas, clima, personal previsto, almacen, equipos y
  herramientas llegan al admin; y lo que el admin crea o corrige en
  inventario, equipos, notas, incidencias, gastos, subcontratistas y
  valuaciones vuelve a la misma obra de la publica. Una sola copia
  index.html por app, sin index_1/index_2/index_3, e interfaz suave
  en claro y oscuro en movil, PC y laptop.
- Temas y fotos (3.1.5.8.0D): misma app sin funciones duplicadas;
  tocar menus o acciones no marca azul en claro ni en oscuro; el tema
  claro queda claro en movil y PC; y en cada obra la accion de fotos
  se ve completa, con conteo y Abrir, sin cambiar su funcion.
- Pasarela (3.1.5.7.0l): prueba de pagos corregida e incluida en la
  suite principal; precios del admin, cero datos bancarios en la
  publica, transferencia cerrada y tarjeta sin guardarse.
- Ajustes: Perfil limpio sin comentarios. Preferencias incluye
  Pantalla y brillo con mantener pantalla encendida. Sistema cierra
  con Almacenamiento, Privacidad y seguridad e Informacion del
  software, donde vive la version y Buscar actualizacion.
- Tres candados de datos (3.1.5.7.0j): la publica descarga y verifica
  la version del servidor antes de subir; una reduccion de obras,
  entradas, lugares o fotos solo sube si el usuario borro en su
  equipo; y antes de cada guardado el servidor conserva la version
  anterior de cada cliente (ultimas 20) en vigia_estados_historial,
  restaurable desde el admin en Configuracion > Respaldo de datos >
  Historial por cliente. La tabla se crea sola al arrancar.
- Anuncios: el menu Anuncios vive solo en el admin (/privada). Desde
  ahi se crea, edita, pausa o borra. La publica no tiene ese menu:
  solo muestra el anuncio activo y vigente que entrega /api/anuncios.

## Como se comunican

Cliente guarda una obra en la publica
-> el backend valida su token de Supabase
-> guarda el estado en PostgreSQL con control de version
-> lo traduce a la privada: cliente, proyecto con presupuesto, avance y
   GPS, documentos, tareas y auditoria.

Tu editas en la privada avance, presupuesto, responsable, zona, estado o
publicacion de un proyecto venido de la publica
-> la obra del cliente se actualiza. Documento o tarea que creas en la
privada para ese proyecto le llega como evidencia o entrada, sin
duplicarse al resincronizar. Borrar el proyecto en la privada archiva la
obra, no destruye datos.

## Estructura empresarial numerada

- 01-Backend/server.js: servidor unico y API de comunicacion.
- 02-Frontend/01-Publica/index.html: VIGIA publica real, con wallpapers,
  clima en GPS e inicio de sesion de clientes.
- 02-Frontend/02-Privada/index.html: Nexgile privada con sesion
  VIGIA ADMIN y puente al backend.
- 02-Frontend/03-Compartido/: configuracion publica, manifiesto instalable,
  service worker e iconos de VIGIA.
- 03-API-Keys/.env.example: nombres de variables, sin valores reales.
- 03-API-Keys/01-guia-api-keys.md: de donde sale cada clave y donde va.
- 04-Env/01-variables.md: que es cada variable.
- 05-Content-View/01-guia-despliegue.md: pasos para subir hoy.
- 05-Content-View/02-auditoria-api-real.md: auditoria de la API real.
- 01-Backend/prueba-comunicacion.js: prueba real de ida y vuelta.
- 06-Base-de-Datos/esquema-supabase.sql: tablas e indices que crea el servidor.
- 08-Pruebas/: reporte de pruebas de la version entregada.
- render.yaml: despliegue en Render. Procfile y Dockerfile: Railway,
  Heroku, Fly.io, VPS o cualquier plataforma con Node o Docker.

## Comandos

- npm install
- npm test
- npm start

En produccion el servidor se niega a arrancar si faltan DATABASE_URL,
SUPABASE_URL, SUPABASE_ANON_KEY o el acceso del administrador, para no
desplegar una app a medias.

## Lanzamiento: version Basica gratis, extras, cobro y respaldo

- La version Basica es gratis siempre: 2 obras activas, 100 fotos y
  adjuntos, bitacora y GPS.
- Cada cliente nuevo tiene un solo mes gratis con las funciones extras
  (Profesional) desde su primer ingreso, guardado en el servidor. Al
  vencer baja a Basica sin perder sus obras: solo no puede crear mas
  obras, subir mas fotos ni usar los extras hasta pagar.
- Profesional: 15 obras, 2,000 fotos, cronograma y vencimientos, informe
  diario PDF y exportacion CSV/Excel. Avanzado: obras y fotos sin limite
  practico, con todas las funciones extras.
- El cobro es PayPal en modo live: credenciales y webhook en Render >
  Environment, precios de Profesional y Avanzado en VIGIA ADMIN >
  Configuracion > Cobro con tarjeta y PayPal. Al pagar, el plan se activa solo y se
  suma al tiempo restante. Los limites se aplican en pantalla y en el
  servidor al guardar y al subir fotos.
- Registro de clientes nuevos: VIGIA_REGISTRO_ABIERTO=true/false.
- Respaldo automatico diario en la base (ultimas 3 copias) y descarga
  completa en Configuracion > Respaldo de datos.
- /api/salud publico solo dice ok y version; el detalle pide sesion
  admin en /api/admin/salud.
- Las fotos no se guardan en el HTML ni en el estado: suben a la tabla
  vigia_fotos de PostgreSQL y en las apps queda solo su URL corta
  /api/fotos/... El scroll de Ajustes y de cada modal queda contenido:
  al llegar al final, la app de atras no se mueve.

## Motores Java, C++ y Python (codigo util, conectado)

- Java: 01-Backend/01-Java/MotorPresupuesto.java calcula subtotal,
  imprevistos, ITBIS y total. Ruta: POST /api/motor/presupuesto
  con {"partidas":[{"cantidad":10,"precioUnitario":250}]}.
- C++: 01-Backend/02-Cpp/motor.cpp cubicacion de hormigon y
  materiales. Ruta: POST /api/motor/cubicacion con
  {"largo":5,"ancho":0.4,"alto":0.6}. El Dockerfile lo compila;
  en Render se compila en el build si hay g++.
- Python: 01-Backend/03-Python/motor_ensayos.py promedia roturas
  por edad y dice si cumple el diseno. Ruta: POST /api/motor/ensayos
  con {"resistenciaDiseno":210,"roturas":[{"edadDias":28,"resistencia":225}]}.

Las tres rutas piden la sesion del cliente, igual que /api/estado.
GET /api/salud publico solo confirma ok y version; el detalle de motores y llaves se ve con sesion admin en /api/admin/salud.

- 3.11.518UI: carpeta limpia sin archivos duplicados _1/_2, portal
  del cliente sin montos ni valor de la obra, service worker que no
  deja la app en blanco sin red y login movil a pantalla completa.

- 3.11.553UI: tarjetas de resumen compactas en PC/macOS (960px),
  cabecera alineada con el marco de las tarjetas, campana de 40px a la
  altura de Ajustes, sin boton Guia en el menu: la guia sale sola una
  vez al cliente nuevo en VIGIA y en el portal del cliente.
