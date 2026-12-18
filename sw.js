// AMP's service worker (docs/phone-app.md). It does three small things and nothing else:
//   1. shows notifications: the page's own "it's done" ones, and the ones the Marketing Server sends when AMP is closed
//      (push, through the sign-in service: tools/amp_push.py, /push/* in auth/worker.js);
//   2. opens AMP at the right page when a notification is tapped;
//   3. on Android, takes photos and videos shared from the phone's gallery (Share → AMP) and hands them to Add photos.
// It never caches the site and never touches the sign-in or any of AMP's data. Shared photos wait in a small holding
// area ("amp-share") only until AMP is open and signed in, then they are removed from it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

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

// Android's share sheet sends the photos here (manifest.webmanifest "share_target").
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "POST" || u.pathname !== new URL("share", self.registration.scope).pathname) return;   // everything else goes straight to the network, untouched
  e.respondWith((async () => {
    try {
      const form = await e.request.formData(), cache = await caches.open("amp-share");
      let n = 0;
      for (const f of form.getAll("media")) {
        if (!f || typeof f === "string" || !f.size) continue;
        await cache.put(new Request(self.registration.scope + "shared/" + Date.now() + "-" + n++), new Response(f, { headers: {
          "Content-Type": f.type || "application/octet-stream", "X-Name": encodeURIComponent(f.name || "photo.jpg"), "X-Modified": String(f.lastModified || Date.now()) } }));
      }
    } catch (err) { /* nothing usable was shared: AMP just opens on Add photos */ }
    return Response.redirect(self.registration.scope + "#/addphotos", 303);
  })());
});
