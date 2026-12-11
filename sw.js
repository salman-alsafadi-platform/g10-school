const CACHE_NAME = 'edu-platform-v17';
const FONT_CACHE = 'edu-fonts-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=17',
  './app.js?v=17',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png',
  './favicon.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== FONT_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // تجاهل الطلبات غير GET وكل روابط Google Apps Script وCloudflare Workers والخدمات السحابية الحية
  if (
    req.method !== 'GET' ||
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('script.googleusercontent.com') ||
    url.hostname.includes('drive.google.com') ||
    url.hostname.includes('meet.google.com') ||
    url.hostname.includes('cdn.jsdelivr.net') ||
    url.hostname.endsWith('.workers.dev') ||
    url.pathname.startsWith('/push/')
  ) {
    return;
  }

  // تخزين خطوط Google Fonts و Material Symbols في كاش مستقل (Cache-First)
  if (url.hostname.includes('fonts.googleapis.com') || url.hostname.includes('fonts.gstatic.com')) {
    event.respondWith(
      caches.open(FONT_CACHE).then((cache) =>
        cache.match(req).then((cached) =>
          cached || fetch(req).then((res) => {
            if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
            return res;
          })
        )
      )
    );
    return;
  }

  // ملفات نفس النطاق فقط باستراتيجية Network-First
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.ok && networkRes.status === 200) {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return networkRes;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') return caches.match('./index.html');
          return new Response('', { status: 503 });
        })
      )
  );
});

// =========================================================================
// استقبال إشعارات الخلفية الحقيقية (Web Push) حتى عند إغلاق التطبيق
// =========================================================================
self.addEventListener('push', (event) => {
  let payload = {
    title: 'المنصة التعليمية — الصف العاشر',
    body: 'يوجد تحديث جديد في المنصة.',
    url: './index.html',
    tag: 'edu-push-' + Date.now()
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch (e) {
      const txt = event.data.text();
      if (txt) payload.body = txt;
    }
  }

  const isBell = Boolean(payload.bell) || /جرس|حصة|استراحة|08:00/i.test((payload.title || '') + ' ' + (payload.body || ''));
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      dir: 'rtl',
      lang: 'ar',
      vibrate: isBell ? [280, 90, 280, 90, 420] : [150, 70, 150],
      tag: payload.tag || 'edu-push',
      renotify: true,
      data: { url: payload.url || './index.html' }
    })
  );
});

// فتح الرابط العميق (Deep Link) عند النقر على الإشعار
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl = (event.notification.data && event.notification.data.url) || './index.html';
  const targetUrl = new URL(rawUrl, self.registration.scope).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.registration.scope) && 'focus' in client) {
          if ('navigate' in client) {
            return client.navigate(targetUrl).then((c) => (c ? c.focus() : client.focus())).catch(() => client.focus());
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
