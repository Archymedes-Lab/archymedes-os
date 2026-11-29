/* global self, URL */
/*
 * Archymedes OS service worker: Web Push reminders only (no caching, no offline copy).
 * The vault sends encrypted pushes; the browser decrypts them and hands this worker {title, body, url, tag}.
 * A tap focuses an open OS window (and opens the task in it) or opens the link.
 */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Archymedes", body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Archymedes";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "",
      tag: typeof data.tag === "string" ? data.tag : undefined,
      data: { url: typeof data.url === "string" ? data.url : "/app/#today" },
      icon: "/icon-192.png",
      badge: "/icon-192.png",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || "/app/#today";
  const url = new URL(raw, self.location.origin);
  // Only ever open our own origin.
  const target = url.origin === self.location.origin ? url : new URL("/app/#today", self.location.origin);
  const taskId = target.searchParams.get("task");
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = wins.find((w) => new URL(w.url).pathname.startsWith("/app"));
      if (open) {
        await open.focus();
        if (taskId) open.postMessage({ type: "open-task", taskId });
        else if ("navigate" in open) await open.navigate(target.href).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(target.href);
    })(),
  );
});
