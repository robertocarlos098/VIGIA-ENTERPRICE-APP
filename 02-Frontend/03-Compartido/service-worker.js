/* VIGIA: red primero para no quedarse con una version vieja de la app.
   Solo guarda la portada como respaldo si no hay conexion. */
const CACHE = 'vigia-red-primero-v10';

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
  event.respondWith((async () => {
    try {
      const respuesta = await fetch(peticion);
      if (peticion.mode === 'navigate' && respuesta.ok) {
        const cache = await caches.open(CACHE);
        await cache.put('/', respuesta.clone());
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
