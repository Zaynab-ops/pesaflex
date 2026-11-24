/* PesaFlex alert notifications (web push). Loaded by the service worker. */
self.addEventListener('push', (event) => {
  let data = { title: 'PesaFlex', body: 'You have a new alert.', url: '/alerts' };
  try { data = { ...data, ...event.data.json() }; } catch (e) { /* plain text or empty push */ }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', data: { url: data.url }, tag: 'pesaflex-alert', renotify: true,
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/alerts';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
