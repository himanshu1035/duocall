// Custom Web Push handler imported by Workbox service worker
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data = { title: 'Our Private Space', body: 'Incoming call', url: '/' };
  try {
    data = { ...data, ...event.data.json() };
  } catch {
    data.body = event.data.text() || data.body;
  }

  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: data.callId ? `call-${data.callId}` : 'incoming-call',
      renotify: true,
      requireInteraction: true,
      vibrate: [250, 150, 250, 150, 250],
      data: { url: data.url || '/', callId: data.callId || null },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
