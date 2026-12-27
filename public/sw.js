const cacheName = "pastevault-app-v3";
const appShell = ["/", "/favicon.svg", "/pastevault-logo.webp"];
const canonicalOrigin = "https://pastevault.kingsleyaremu.com";
const legacyHosts = new Set(["thepastevault.vercel.app", "pastevault-lime.vercel.app"]);
const isLegacyHost = legacyHosts.has(self.location.hostname);

self.addEventListener("install", (event) => {
  if (isLegacyHost) {
    event.waitUntil(self.skipWaiting());
    return;
  }

  event.waitUntil(
    caches.open(cacheName)
      .then((cache) => cache.addAll(appShell))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  if (isLegacyHost) {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
        .then(() => self.registration.unregister())
        .then(() => self.clients.matchAll({ type: "window", includeUncontrolled: true }))
        .then((clients) => Promise.all(
          clients.map((client) => {
            try {
              const current = new URL(client.url);
              const next = `${canonicalOrigin}${current.pathname}${current.search}${current.hash}`;
              return client.navigate(next);
            } catch {
              return client.navigate(canonicalOrigin);
            }
          })
        ))
    );
    return;
  }

  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== cacheName).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (isLegacyHost) {
    return;
  }

  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/_vercel/")) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/"))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;

      return fetch(request).then((response) => {
        if (response.ok && !response.redirected) {
          const copy = response.clone();
          caches.open(cacheName).then((cache) => cache.put(request, copy));
        }
        return response;
      });
    })
  );
});
