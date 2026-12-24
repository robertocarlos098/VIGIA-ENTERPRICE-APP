# VIGIA Android y Apple: guia de lanzamiento

La app nativa es la MISMA publica de siempre, envuelta con Capacitor 8.
No hay otra interfaz ni otra logica. El backend sigue en Render y los
datos en Supabase.

## Lo que ya quedo preparado en 3.11.572UI

- Menu de Ajustes mobile estrecho (348px), coherente con los demas menus.
- Puente nativo: dentro de Android/Apple las llamadas /api van a
  https://vigia-sio1.onrender.com y el servidor acepta los origenes
  del WebView (capacitor://localhost y https://localhost).
- En la app nativa se oculta el cobro PayPal externo (las tiendas
  exigen su cobro para suscripciones digitales; en web sigue igual).
- Manifest con id, categorias e iconos 192/512/maskable.
- Esta carpeta: capacitor.config.json, package.json y preparar-www.js
  que arma www/ desde 01-Publica + 03-Compartido y baja la
  configuracion publica real para que el login funcione.

## Identificador de la app (confirmar antes de subir)

com.rcprosystems.vigia

Es permanente en ambas tiendas. Si quieres otro, se cambia en
capacitor.config.json ANTES de crear los proyectos nativos.

## Requisitos de herramienta (diciembre 2026)

- Node 22 o mas.
- Android: Android Studio actual, JDK 21. Google Play exige target
  API 36 (Android 16) para apps nuevas desde el 31 ago 2026;
  Capacitor 8 ya apunta a API 36.
- Apple: Mac con Xcode 26 o mas (SDK iOS 26) para subir a
  App Store Connect desde el 28 abr 2026. Capacitor 8 pide iOS 15+.

## Crear los proyectos nativos (una sola vez, en tu Mac)

Dentro de esta carpeta 07-Movil-Android-Apple:

    npm install
    npm run preparar
    npx cap add android
    npx cap add ios

Despues, cada version nueva:

    npm run sincronizar
    npm run android   (abre Android Studio)
    npm run apple     (abre Xcode)

## Permisos a declarar

Android (android/app/src/main/AndroidManifest.xml, dentro de manifest):

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

Apple (ios/App/App/Info.plist): textos en espanol para
NSLocationWhenInUseUsageDescription, NSCameraUsageDescription y
NSPhotoLibraryUsageDescription explicando obra, fotos y GPS.

## Bloqueos reales antes de enviar a tiendas

1. Eliminar cuenta dentro de la app: hoy no existe. Apple (5.1.1(v))
   y Google Play lo exigen si se puede crear cuenta. Google ademas
   pide una pagina web para pedir el borrado sin la app.
2. Cobro de suscripcion: en tiendas debe ser App Store / Google Play
   Billing, o la app nativa no vende (solo entra quien ya pago en web).
   Decidir antes de enviar.
3. Login con Google en Apple: si se ofrece login de terceros, Apple
   exige tambien Sign in with Apple funcionando.
4. Politica de privacidad publica en una URL y formularios de datos
   (Data safety en Play, Privacy en App Store Connect).
5. Cuentas de desarrollador: Google Play Console y Apple Developer,
   firma de Android (guardar la llave: sin ella no hay actualizaciones)
   y certificados de Apple.
6. Capturas de tienda reales (telefono y tablet), icono 1024 para
   Apple y descripcion de la ficha.

## Prueba antes de compilar

- Login correo/contrasena dentro de la app nativa.
- Obras, fotos y GPS con permisos aceptados y denegados.
- Tema oscuro/claro segun el telefono, menu de Ajustes estrecho.
- Sin red: la app abre y no queda en blanco.
