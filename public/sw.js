// Caching policy (security review):
// - Only /_next/static/ (content-hashed, public) is cached, cache-first.
// - /api/*, pages (authenticated HTML) and RSC payloads are never intercepted
//   or cached: they go straight to the network, so nothing of one account is
//   left on the device for the next one.
// - The cache name carries the build id when the page registers
//   "/sw.js?v=<NEXT_PUBLIC_BUILD_ID>"; otherwise the version below. Every other
//   cache (including "kogno-v2", which held whole pages) is deleted on activate.
const CACHE_VERSION = "kogno-v3"
const BUILD_ID = new URL(self.location.href).searchParams.get("v")
const CACHE_NAME = BUILD_ID ? `${CACHE_VERSION}-${BUILD_ID}` : CACHE_VERSION
const MAX_STATIC_ENTRIES = 300

self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

async function trimCache(cache) {
  const keys = await cache.keys()
  if (keys.length <= MAX_STATIC_ENTRIES) return
  await Promise.all(keys.slice(0, keys.length - MAX_STATIC_ENTRIES).map((k) => cache.delete(k)))
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME)
  const cached = await cache.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok && response.type === "basic") {
    await cache.put(request, response.clone())
    trimCache(cache).catch(() => {})
  }
  return response
}

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // API calls and authenticated pages / RSC payloads: not intercepted.
  if (url.pathname.startsWith("/api/")) return
  if (request.mode === "navigate") return
  if (url.searchParams.has("_rsc") || request.headers.get("RSC")) return
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request))
  }
})

// Same-origin paths only ("/notes/…"), never "//host" or a full URL.
function safePath(url) {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || /[\\\u0000-\u001f]/.test(url)) return "/notes"
  try {
    const resolved = new URL(url, self.location.origin)
    if (resolved.origin !== self.location.origin) return "/notes"
    return resolved.pathname + resolved.search + resolved.hash
  } catch {
    return "/notes"
  }
}

// ─── Meeting notifications (NOT-12) ───────────────────────
// Payload from src/server/services/push.ts: { title, body, url, tag, kind,
// eventIds, seriesId, seriesTitle, eventEnd, actions }.

self.addEventListener("push", (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: "Kogno", body: event.data ? event.data.text() : "" }
  }
  const title = data.title || "Kogno"
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      tag: data.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      actions: Array.isArray(data.actions) ? data.actions.slice(0, 3) : [],
      data,
    })
  )
})

async function postAction(action, data) {
  const sub = await self.registration.pushManager.getSubscription()
  return fetch("/api/push/actions", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action,
      eventIds: data.eventIds || [],
      seriesId: data.seriesId || null,
      title: data.seriesTitle || null,
      eventEnd: data.eventEnd || null,
      endpoint: sub ? sub.endpoint : null,
    }),
  }).catch(() => {})
}

async function openUrl(rawUrl) {
  const url = safePath(rawUrl)
  const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  for (const client of all) {
    if (new URL(client.url).origin === self.location.origin && "focus" in client) {
      await client.focus()
      if ("navigate" in client) return client.navigate(url)
      return
    }
  }
  return self.clients.openWindow(url)
}

self.addEventListener("notificationclick", (event) => {
  const data = (event.notification && event.notification.data) || {}
  event.notification.close()
  const action = event.action
  if (action === "remind_end") {
    event.waitUntil(postAction("remind_end", data))
    return
  }
  if (action === "never") {
    event.waitUntil(postAction("never", data))
    return
  }
  // A tap (iPhone has no buttons) or "Open note".
  event.waitUntil(Promise.all([postAction("clicked", data), openUrl(data.url || "/notes")]))
})
