// Service worker de la page de suivi Balise : affiche les notifications envoyées par le serveur
// (alertes, fin d'alerte, retour) même quand la page est fermée.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (event) { event.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { body: event.data ? event.data.text() : '' }; }
  var alert = !!d.alert;
  event.waitUntil(self.registration.showNotification(d.title || 'Balise', {
    body: d.body || '',
    icon: '/apple-touch-icon.png',
    tag: d.tag || 'balise',
    renotify: true,
    requireInteraction: alert,
    vibrate: alert ? [500, 250, 500, 250, 500] : [200],
    data: { url: d.url || '/suivi/' },
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = (event.notification.data && event.notification.data.url) || '/suivi/';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].url === url && 'focus' in list[i]) return list[i].focus();
    }
    return self.clients.openWindow(url);
  }));
});
