/* VIGIA: una sola entrada.
   Red primero: si Render responde, entra la version nueva directo.
   Si Render esta dormido o no hay internet, entra la copia guardada
   UNA vez y la nueva se guarda en silencio para la proxima apertura.
   Nunca se pinta la vieja y despues se reemplaza por la nueva. */
const CACHE = 'vigia-red-primero-3.11.515UI-v79';
const ESPERA_RED_MS = 4000;

/* La version nueva del service worker entra sola, sin esperar a que
   el cliente toque un boton ni recargar la app abierta. */
self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const nombres = await caches.keys();
    await Promise.all(nombres.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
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
  if (!esPublica || peticion.mode !== 'navigate') return;
  /* Sin {cache:'no-store'} sobre una navegacion: el servidor ya manda
     no-store y ese override puede tumbar el fetch en el movil. */
  const respuestaRed = fetch(peticion);
  const guardarCopia = respuestaRed.then(async (respuesta) => {
    if (!respuesta.ok) return;
    try {
      const cache = await caches.open(CACHE);
      await cache.put(url.pathname, respuesta.clone());
    } catch (error) { /* el respaldo es opcional */ }
  }).catch(() => {});
  event.waitUntil(guardarCopia);
  event.respondWith((async () => {
    const respaldo = await caches.match(url.pathname) || await caches.match('/');
    if (!respaldo) return respuestaRed;
    /* Carrera unica: gana la red si responde a tiempo; si no, la copia.
       Lo que pierda no reemplaza la pantalla despues. */
    const ganadora = await Promise.race([
      respuestaRed.then((r) => (r.ok ? r : respaldo)).catch(() => respaldo),
      new Promise((resolve) => setTimeout(() => resolve(respaldo), ESPERA_RED_MS))
    ]);
    return ganadora;
  })());
});
