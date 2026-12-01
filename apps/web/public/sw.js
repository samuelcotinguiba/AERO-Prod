// Aero service worker: shows push notifications and opens the right screen on tap.
// No offline cache on purpose: the app always shows live data, and nothing private is kept on the device.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "Aero", body: event.data ? event.data.text() : "" };
  }
  const title = String(data.title || "Aero").slice(0, 120);
  // Only same-site paths are opened on tap.
  const url = typeof data.url === "string" && data.url.startsWith("/") && !data.url.startsWith("//") ? data.url : "/";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: String(data.body || "").slice(0, 300),
      tag: data.tag || undefined,
      // A "resolved" replaces the "opened" one (same tag) quietly; a new critical one asks for attention.
      renotify: !!data.tag && !data.resolved,
      requireInteraction: data.severity === "critical" && !data.resolved,
      silent: !!data.resolved,
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = wins.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        // Safari may refuse navigate(): then open the page instead.
        try {
          await open.focus();
          if (await open.navigate(target)) return;
        } catch {}
      }
      return self.clients.openWindow(target);
    })(),
  );
});

// The browser rotated the subscription: tell the server (cookie session, same origin).
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const res = await fetch("/api/me/push", { credentials: "include" });
      if (!res.ok) return;
      const { publicKey } = await res.json();
      if (!publicKey) return;
      const pad = "=".repeat((4 - (publicKey.length % 4)) % 4);
      const raw = atob((publicKey + pad).replace(/-/g, "+").replace(/_/g, "/"));
      const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await fetch("/api/me/push", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
    })(),
  );
});
