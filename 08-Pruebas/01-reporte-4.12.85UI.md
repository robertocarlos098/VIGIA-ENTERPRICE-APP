# Reporte de pruebas VIGIA 4.12.85UI

Fecha: 27/12/2026. Pruebas en maquina virtual local, servidor real
de VIGIA con datos temporales. No se toco produccion ni Supabase.

## Correccion aplicada, sin desprogramar

- Misma interfaz y mismo ribbon. No se quito ninguna funcion.
- Conteo antes/despues igual en botones, formularios, inputs,
  selects y textareas: publica 204/13/118/42/6, admin 97/2/74/33/2,
  cliente 31/1/1/1/0. Solo se agrego un bloque de estilo y uno de
  script por area.
- Politicas, seguridad y terminos en letra pequena: login y
  Privacidad y seguridad en la publica, login y nota de privacidad
  en admin, pie del portal cliente.
- Fotos: en el aviso de camara/subida queda el permiso y la
  privacidad: al subir, VIGIA puede guardar la foto en la obra y
  mostrarla al cliente autorizado; solo fotos con derecho a
  compartir.
- Minimizar/maximizar: el zoom de Aplicacion se limita solo en
  ventana estrecha (menos de 760px, maximo 100%) y el del Dock en
  menos de 520px, para que la app no se destruya al achicar; al
  maximizar vuelve el valor guardado. Al redimensionar se apagan
  las transiciones un instante para que no tiemble.
- Actualizaciones en el lugar: service worker 4.12.85UI-v133,
  red primero, sin recargar de golpe la ventana abierta y sin
  cache de /api. La version nueva entra en la proxima apertura o
  con Actualizar ahora, sin quitar el ribbon ni funciones.

## Pruebas reales

- Sintaxis: 84 + 18 + 14 scripts internos de las tres areas, cero
  fallos. server.js, prueba, configuracion, service worker y
  preparar-www.js con node --check, cero fallos.
- Servidor local: prueba-comunicacion.js 24/24 bien. Salud y
  version 4.12.85UI, publica, /instalar, admin, cliente, ribbon y
  legal de fotos, legal admin y cliente, manifest, service worker,
  configuracion sin llave secreta, los 5 PNG compartidos,
  /api/version alineada, anuncios, login admin malo rechazado,
  login admin correcto con token, sesion con token y motor sin
  sesion rechazado.
- Iconos: icon-192, icon-512, icon-maskable-512, logo-vigia y
  og-vigia 1200x630, generados desde el logo real incrustado en la
  publica porque los PNG compartidos no venian en los archivos.
- Movil: preparar-www.js arma www con index.html + 03-Compartido.
  Sin red en la maquina virtual no bajo la configuracion real;
  en tu Mac la baja de https://vigia-sio1.onrender.com.
- Motores: Java presupuesto y Python ensayos ejecutados con JSON
  real y salida correcta. C++ no se compilo en esta maquina
  virtual porque no trae g++; el Dockerfile lo compila en Render
  y el servidor tiene respaldo si el binario falta.

## Antes de subir

Sube el contenido del ZIP a la raiz de GitHub, sin carpeta dentro
de carpeta. En la raiz quedan package.json, render.yaml,
Dockerfile, 01-Backend y 02-Frontend. No borres las variables que
ya tienes en Render > Environment.
