// AMP's service worker (docs/phone-app.md). It does two small things and nothing else:
//   1. shows notifications: the page's own "it's done" ones, and the ones the Marketing Server sends when AMP is closed
//      (push, through the sign-in service: tools/amp_push.py, /push/* in auth/worker.js);
//   2. opens AMP at the right page when a notification is tapped.
// It never caches the site and never touches the sign-in or any of AMP's data.
self.addEventListener("install", () => self.skipWaiting());
// "amp-share" held photos shared to Add photos (removed 2026-12-22): cleared from phones that still have it.
self.addEventListener("activate", e => e.waitUntil(Promise.all([self.clients.claim(), caches.delete("amp-share")])));

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: "AMP", body: e.data ? e.data.text() : "" }; }
  const scope = self.registration.scope;
  e.waitUntil(self.registration.showNotification(d.title || "AMP", {
    body: String(d.body || "").slice(0, 180), tag: d.tag || "amp", icon: scope + "icons/icon-192.png", badge: scope + "icons/badge-192.png",
    data: { url: new URL(d.url || "./", scope).href },
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => "focus" in c);
    if (!open) return self.clients.openWindow(url);
    open.postMessage({ amp: "goto", url });
    return open.focus();
  }));
});
