const CACHE = 'boletos-push-v2';
const ASSETS = ['./', 'index.html', 'styles.css', 'config.js', 'domain.js', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.includes('/api/')) return;
  if (event.request.mode === 'navigate') {
    event.respondWith(fetch(event.request).catch(() => caches.match('index.html')));
    return;
  }
  event.respondWith(
    caches.match(event.request).then(cached => cached || fetch(event.request).then(response => {
      if (response.ok && url.origin === self.location.origin) {
        const copy = response.clone();
        caches.open(CACHE).then(cache => cache.put(event.request, copy));
      }
      return response;
    }))
  );
});

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; }
  catch { payload = { body: event.data?.text() || '' }; }
  const title = payload.title || 'Controle de Boletos';
  const options = {
    body: payload.body || 'Você tem um boleto perto do vencimento.',
    icon: payload.icon || 'icon-192.png',
    badge: payload.badge || 'icon-192.png',
    tag: payload.tag || 'controle-de-boletos',
    renotify: true,
    data: { url: payload.data?.url || './' }
  };
  // Ação opcional onde o navegador suporta (Android/Chrome). No iPhone ela é
  // ignorada e o caminho principal continua: tocar na notificação abre a cobrança.
  if (payload.data?.saleId && typeof Notification !== 'undefined' && Notification.maxActions > 0) {
    options.actions = [{ action: 'cobrar', title: 'Abrir cobrança' }];
  }
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './', self.location.href).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        if ('navigate' in client) await client.navigate(target).catch(() => {});
        return client.focus();
      }
    }
    return self.clients.openWindow(target);
  })());
});

function readPushContext() {
  return new Promise(resolve => {
    const request = indexedDB.open('boletos-push', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onerror = () => resolve(null);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('kv', 'readonly');
      const get = tx.objectStore('kv').get('context');
      get.onsuccess = () => { db.close(); resolve(get.result || null); };
      get.onerror = () => { db.close(); resolve(null); };
    };
  });
}

self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil((async () => {
    const options = event.oldSubscription?.options;
    if (!options?.applicationServerKey) return;
    const subscription = event.newSubscription ||
      await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: options.applicationServerKey
      });
    const context = await readPushContext();
    if (!context?.token) return;
    await fetch(`${context.apiBase || ''}/api/subscriptions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${context.token}`
      },
      body: JSON.stringify(subscription.toJSON())
    });
  })().catch(() => {}));
});
