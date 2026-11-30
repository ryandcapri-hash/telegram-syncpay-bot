const CACHE_NAME = 'black-hot-shell-v4';
const SHELL_FILES = [
  '/admin/index.html',
  '/admin/styles.css',
  '/admin/app.js',
  '/admin/icons/icon-192.png',
  '/admin/icons/apple-touch-icon.png',
  '/admin/images/black-hot-logo.jpg',
  '/admin/audio/venda.mp3',
  '/manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('black-hot-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (!SHELL_FILES.includes(url.pathname) && url.pathname !== '/admin/' && url.pathname !== '/admin') return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await caches.match(request)) || (await caches.match('/admin/index.html')) || Response.error();
    }
  })());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch {}
  const notification = {
    id: String(payload.id || `push:${Date.now()}`),
    kind: ['sale', 'pix', 'test'].includes(payload.kind) ? payload.kind : 'test',
    title: String(payload.title || 'Atualização do painel').slice(0, 80),
    body: String(payload.body || 'Abra o painel Black Hot para ver os detalhes.').slice(0, 180),
    url: String(payload.url || '/admin#overview'),
  };
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((client) => client.postMessage({ type: 'black-hot-push', notification }));
    await self.registration.showNotification(notification.title, {
      body: notification.body,
      icon: '/admin/icons/icon-192.png',
      badge: '/admin/icons/icon-192.png',
      tag: notification.id,
      renotify: false,
      data: { url: notification.url },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/admin#overview', self.location.origin).href;
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if (new URL(client.url).origin !== self.location.origin) continue;
      if ('navigate' in client) await client.navigate(target);
      return client.focus();
    }
    return self.clients.openWindow(target);
  })());
});
