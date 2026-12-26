// Loaded by the service worker. The browser wakes it about once a day (only for
// installed apps, and only if the user turned reminders on) to say how many lines
// are due. It reads the app's data and never writes to it.

function readKeys(keys) {
  return new Promise((resolve) => {
    const open = indexedDB.open("keyval-store");
    // No data yet. Creating the database here would leave it without its store.
    open.onupgradeneeded = () => open.transaction.abort();
    open.onerror = () => resolve([]);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const tx = db.transaction("keyval", "readonly");
        const reads = keys.map((k) => tx.objectStore("keyval").get(k));
        tx.oncomplete = () => resolve(reads.map((r) => r.result));
        tx.onabort = () => resolve([]);
      } catch {
        resolve([]);
      } finally {
        db.close();
      }
    };
  });
}

const openWindows = () =>
  self.clients.matchAll({ type: "window", includeUncontrolled: true });

async function remind() {
  const windows = await openWindows();
  if (windows.some((w) => w.visibilityState === "visible")) return;

  const [studies, text] = await readKeys(["chessmemo.studies", "chessmemo.reminder"]);
  if (!Array.isArray(studies) || !text || text.vacation) return;
  const now = Date.now();
  const lines = studies.flatMap((s) => s.lines ?? []).filter((l) => !l.paused);
  const due = lines.filter((l) => l.sched?.due <= now);
  let n = due.length;
  // With a daily packet, what's left of today's (as in `src/plan.ts`).
  if (text.daily > 0) {
    const start = new Date(now).setHours(0, 0, 0, 0);
    const today = (l) => (l.sched?.lastReview ?? 0) >= start;
    const left = Math.max(0, text.daily - lines.filter(today).length);
    n = Math.min(left, due.filter((l) => !today(l)).length);
  }
  if (n === 0) return;

  const [one, other] = text.due.split("|");
  const form = new Intl.PluralRules(text.lang).select(n) === "one" ? one : other;
  await self.registration.showNotification("ChessReMind", {
    body: form.replace("{n}", n.toLocaleString(text.lang)),
    icon: "icon-192.png",
    tag: "due-lines", // replaces the previous one instead of piling up
    lang: text.lang,
  });
}

self.addEventListener("periodicsync", (e) => {
  if (e.tag === "due-lines") e.waitUntil(remind());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    openWindows().then((w) =>
      w[0] ? w[0].focus() : self.clients.openWindow(self.registration.scope),
    ),
  );
});
