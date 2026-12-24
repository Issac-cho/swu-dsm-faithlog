const CACHE_NAME = 'swu-dsm-faithlog-v2';

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { /* A visible fallback is required even for malformed pushes. */ }
  event.waitUntil(self.registration.showNotification(data.title || 'FaithLog 알림', {
    body: data.body || '앱에서 내용을 확인해주세요.',
    icon: '/icon-192x192.png', badge: '/icon-192x192.png',
    tag: data.tag || 'faithlog',
    data: { url: data.url || '/app/dashboard' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/app/dashboard', self.location.origin);
  const url = target.origin === self.location.origin && target.pathname.startsWith('/app/') ? target.href : self.location.origin + '/app/dashboard';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin && 'navigate' in client) {
        await client.navigate(url);
        return client.focus();
      }
    }
    return self.clients.openWindow(url);
  }));
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(['/']);
    })
  );
});

self.addEventListener('fetch', (event) => {
  // Empty fetch handler is required for PWA installability,
  // but we don't intercept requests to avoid "response served by service worker has redirections" error on iOS.
});
