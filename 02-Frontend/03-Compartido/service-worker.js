/* VIGIA: una sola entrada.
   Red primero: si Render responde, entra la version nueva directo.
   Si Render esta dormido o no hay internet, entra la copia guardada
   UNA vez y la nueva se guarda en silencio para la proxima apertura.
   Nunca se pinta la vieja y despues se reemplaza por la nueva. */
const CACHE = 'vigia-red-primero-4.12.66UI-v120';
const ESPERA_RED_MS = 4000;

/* La version nueva del service worker entra sola, sin esperar a que
   el cliente toque un boton ni recargar la app abierta. */
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    /* Copia de arranque: si la primera apertura siguiente es sin red,
       la app abre igual en vez de quedar en blanco. */
    try {
      const cache = await caches.open(CACHE);
      if (!(await cache.match('/'))) {
        const respuesta = await fetch('/');
        if (respuesta.ok) await cache.put('/', respuesta.clone());
      }
    } catch (error) { /* sin red al instalar: se guarda en la proxima visita */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    /* Antes de borrar la cache vieja, pasar su copia a la nueva:
       borrar primero dejaba la app en blanco si se abria sin red. */
    const nombres = await caches.keys();
    const nueva = await caches.open(CACHE);
    for (const ruta of ['/', '/privada']) {
      if (await nueva.match(ruta)) continue;
      const copiaVieja = await caches.match(ruta);
      if (copiaVieja) {
        try { await nueva.put(ruta, copiaVieja.clone()); } catch (error) {}
      }
    }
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
  const esPrivada = url.pathname === '/privada' || url.pathname === '/admin';
  if ((!esPublica && !esPrivada) || peticion.mode !== 'navigate') return;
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
    let respaldo = await caches.match(url.pathname) ||
      await caches.match(esPrivada ? '/privada' : '/');
    if (respaldo && !esPrivada) {
      try {
        const texto = await respaldo.clone().text();
        if (!texto.includes('id="vigia-arranque"')) respaldo = null;
      } catch (error) { respaldo = null; }
    }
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
