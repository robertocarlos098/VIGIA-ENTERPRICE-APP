/* VIGIA Mobile 4.12.116UI: instalable y abre sin internet.
   Solo guarda la app movil; nunca guarda respuestas de la API. */
var CACHE = 'vigia-mobile-4.12.116UI';
var ARCHIVOS = ['./', './index.html', './01-configuracion.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(ARCHIVOS); })
    .then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (claves) {
    return Promise.all(claves.filter(function (c) {
      return c.indexOf('vigia-mobile-') === 0 && c !== CACHE;
    }).map(function (c) { return caches.delete(c); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin ||
      url.pathname.indexOf('/api/') !== -1) return;
  e.respondWith(fetch(e.request).then(function (r) {
    var copia = r.clone();
    caches.open(CACHE).then(function (c) { c.put(e.request, copia); });
    return r;
  }).catch(function () {
    return caches.match(e.request, { ignoreSearch: true })
      .then(function (r) { return r || caches.match('./index.html'); });
  }));
});

/* Avisos push: muestra la notificacion y abre VIGIA al tocarla. */
self.addEventListener('push', (event) => {
  let datos = {};
  try { datos = event.data ? event.data.json() : {}; } catch (e) { datos = {}; }
  const titulo = datos.titulo || datos.title || 'VIGIA';
  event.waitUntil(self.registration.showNotification(titulo, {
    body: datos.texto || datos.body || '',
    icon: '/03-Compartido/icon-192.png',
    badge: '/03-Compartido/icon-192.png',
    data: { url: datos.url || '/' }
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const destino = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((lista) => {
    for (const c of lista) { if ('focus' in c) { c.navigate(destino); return c.focus(); } }
    return clients.openWindow(destino);
  }));
});
