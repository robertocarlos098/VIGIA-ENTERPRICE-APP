/* VIGIA: entra la version NUEVA, forzada.
   Con internet se espera la respuesta del servidor aunque Render
   tarde en despertar: la copia vieja ya no gana ninguna carrera.
   La copia guardada solo entra si la red falla (sin internet).
   Al activarse una version nueva borra las caches viejas, sin
   recargar de golpe ninguna ventana abierta. */
const CACHE = 'vigia-red-primero-4.12.107UI-v139';

/* La version nueva del service worker entra sola, sin esperar a que
   el cliente toque un boton ni recargar la app abierta. */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    /* Copia de arranque: si la primera apertura siguiente es sin red,
       la app abre igual en vez de quedar en blanco. */
    try {
      const cache = await caches.open(CACHE);
      await Promise.all(['/', '/privada', '/admin', '/cliente'].map(async (ruta) => {
        const respuesta = await fetch(ruta, { cache: 'no-store' });
        if (respuesta.ok) await cache.put(ruta, respuesta.clone());
      }));
    } catch (error) { /* sin red al instalar: se guarda en la proxima visita */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    /* La copia vieja NO pasa a la nueva: se borra. Si habia una
       version anterior instalada, cualquier ventana abierta con
       ella se recarga de golpe a la nueva. */
    const nombres = await caches.keys();
    const habiaVieja = nombres.some((n) => n !== CACHE);
    await Promise.all(nombres.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
    /* Sin navegar las ventanas abiertas: recargarlas de golpe
       cerraba la app usando y a veces caia en el login. La copia
       nueva entra en la proxima apertura o con Actualizar ahora,
       porque la navegacion siempre pide primero al servidor. */
  })());
});

self.addEventListener('fetch', (event) => {
  const peticion = event.request;
  if (peticion.method !== 'GET') return;
  const url = new URL(peticion.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  const esPublica = url.pathname === '/' || url.pathname === '/publica' ||
    url.pathname === '/instalar';
  const esPrivada = url.pathname === '/privada' || url.pathname === '/admin';
  if ((!esPublica && !esPrivada) || peticion.mode !== 'navigate') return;
  /* Pedida fresca al servidor, sin cache del navegador: asi el
     movil no resucita la version vieja. */
  const respuestaRed = fetch(new Request(url.href, { cache: 'no-store', credentials: 'same-origin' }));
  const guardarCopia = respuestaRed.then(async (respuesta) => {
    if (!respuesta.ok) return;
    try {
      const cache = await caches.open(CACHE);
      await cache.put(url.pathname, respuesta.clone());
    } catch (error) { /* el respaldo es opcional */ }
  }).catch(() => {});
  event.waitUntil(guardarCopia);
  event.respondWith((async () => {
    let respaldo = await caches.match(url.pathname) ||
      await caches.match(esPrivada ? '/privada' : '/');
    if (respaldo && !esPrivada) {
      try {
        const texto = await respaldo.clone().text();
        if (!texto.includes('id="vigia-splash"')) respaldo = null;
      } catch (error) { respaldo = null; }
    }
    /* Sin carrera: con internet entra la del servidor, tarde lo
       que tarde Render en despertar. La copia solo si la red falla. */
    try {
      let respuesta = await respuestaRed;
      if (!respuesta.ok && [502, 503, 504].includes(respuesta.status)) {
        await new Promise((r) => setTimeout(r, 3000));
        try {
          const otra = await fetch(new Request(url.href,
            { cache: 'no-store', credentials: 'same-origin' }));
          if (otra.ok) respuesta = otra;
        } catch (error) { /* queda el respaldo */ }
      }
      return respuesta.ok ? respuesta : (respaldo || respuesta);
    } catch (error) {
      if (respaldo) return respaldo;
      throw error;
    }
  })());
});
