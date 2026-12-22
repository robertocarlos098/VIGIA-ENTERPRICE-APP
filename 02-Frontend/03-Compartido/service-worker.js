/* VIGIA: red primero para no quedarse con una version vieja.
   La portada solo se guarda una vez como respaldo sin conexion;
   reescribirla en cada visita frizaba la carga. */
const CACHE = 'vigia-red-primero-3.1.5.8.0D-v48';

/* Sin skipWaiting automatico: la version nueva espera en segundo plano
   hasta que el cliente toca Actualizar ahora. La app no se cierra sola. */
self.addEventListener('install', () => {});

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
  /* La portada se pide sin cache del navegador: si no, el movil
     recargaba la copia vieja y la actualizacion no bajaba. */
  const respuestaRed = (esPublica && peticion.mode === 'navigate')
    ? fetch(peticion, { cache: 'no-store' })
    : fetch(peticion);
  /* Respaldo sin conexion solo de la publica. Se renueva unicamente
     cuando cambia el ETag, o sea cuando Render sube una version nueva;
     el admin nunca se guarda como portada. */
  event.waitUntil(respuestaRed.then(async (respuesta) => {
    if (!esPublica || peticion.mode !== 'navigate' || !respuesta.ok) return;
    const copia = respuesta.clone();
    try {
      const cache = await caches.open(CACHE);
      const anterior = await cache.match('/');
      const etagNuevo = respuesta.headers.get('etag');
      const etagViejo = anterior && anterior.headers.get('etag');
      if (!anterior || !etagNuevo || etagNuevo !== etagViejo) {
        await cache.put('/', copia);
      }
    } catch (error) { /* el respaldo es opcional */ }
  }).catch(() => {}));
  event.respondWith(respuestaRed.catch(async (error) => {
    if (esPublica && peticion.mode === 'navigate') {
      const respaldo = await caches.match('/');
      if (respaldo) return respaldo;
    }
    throw error;
  }));
});
