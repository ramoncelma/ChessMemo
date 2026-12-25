// Takes the place of the app's service worker at the old address. Installed copies of
// the app fetch this, drop their offline files and show the notice. What the user stored
// (IndexedDB, localStorage) is left alone.

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Other sites on the same domain share the caches: delete only this app's.
      for (const key of await caches.keys())
        if (key.includes(self.registration.scope) || key === "engine" || key === "pieces")
          await caches.delete(key);
      await self.registration.unregister();
      for (const client of await self.clients.matchAll({ type: "window" }))
        client.navigate(client.url).catch(() => {});
    })(),
  );
});
