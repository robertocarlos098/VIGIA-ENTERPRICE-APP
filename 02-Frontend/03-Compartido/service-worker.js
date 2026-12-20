/* VIGIA: red primero para no quedarse con una version vieja.
   La portada solo se guarda una vez como respaldo sin conexion;
   reescribirla en cada visita frizaba la carga. */
const CACHE = 'vigia-red-primero-v21';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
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
  event.respondWith((async () => {
    try {
      const respuesta = await fetch(peticion);
      if (peticion.mode === 'navigate' && respuesta.ok) {
        const cache = await caches.open(CACHE);
        if (!(await cache.match('/'))) {
          await cache.put('/', respuesta.clone());
        }
      }
      return respuesta;
    } catch (error) {
      if (peticion.mode === 'navigate') {
        const respaldo = await caches.match('/');
        if (respaldo) return respaldo;
      }
      throw error;
    }
  })());
});
