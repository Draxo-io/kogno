import { readFileSync } from "node:fs"
import path from "node:path"
import vm from "node:vm"
import { describe, expect, it, vi } from "vitest"

// Loads public/sw.js in a sandbox with a fake service-worker global.
function loadWorker(scriptUrl = "https://kogno.app/sw.js") {
  const listeners: Record<string, (event: unknown) => void> = {}
  const cacheStore = { match: vi.fn(), put: vi.fn(), keys: vi.fn(async () => []), delete: vi.fn() }
  const caches = {
    open: vi.fn(async () => cacheStore),
    keys: vi.fn(async () => ["kogno-v2", "kogno-v3"]),
    delete: vi.fn(async () => true),
  }
  const self = {
    location: new URL(scriptUrl),
    addEventListener: (type: string, fn: (event: unknown) => void) => { listeners[type] = fn },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}), matchAll: vi.fn(async () => []), openWindow: vi.fn(async () => null) },
    registration: { showNotification: vi.fn(), pushManager: { getSubscription: vi.fn(async () => null) } },
  }
  const response = { ok: true, type: "basic", clone: () => ({}) }
  const context = vm.createContext({ self, caches, URL, fetch: vi.fn(async () => response), Promise, console })
  vm.runInContext(readFileSync(path.resolve(__dirname, "../../../public/sw.js"), "utf8"), context)
  return { listeners, context, caches, self }
}

function fetchEvent(url: string, init: { mode?: string; headers?: Record<string, string>; method?: string } = {}) {
  const respondWith = vi.fn()
  const headers = new Headers(init.headers ?? {})
  return { event: { request: { url, method: init.method ?? "GET", mode: init.mode ?? "cors", headers }, respondWith }, respondWith }
}

describe("service worker caching", () => {
  it("never intercepts the API, pages or RSC payloads", () => {
    const { listeners } = loadWorker()
    for (const [url, init] of [
      ["https://kogno.app/api/tasks", {}],
      ["https://kogno.app/api/notes/search?q=x", {}],
      ["https://kogno.app/tasks", { mode: "navigate" }],
      ["https://kogno.app/notes?_rsc=abc", {}],
      ["https://kogno.app/notes", { headers: { RSC: "1" } }],
      ["https://other.example/_next/static/x.js", {}],
      ["https://kogno.app/_next/static/x.js", { method: "POST" }],
    ] as const) {
      const { event, respondWith } = fetchEvent(url, init)
      listeners.fetch(event)
      expect(respondWith, url).not.toHaveBeenCalled()
    }
  })

  it("serves /_next/static/ cache-first", async () => {
    const { listeners } = loadWorker()
    const { event, respondWith } = fetchEvent("https://kogno.app/_next/static/chunks/app.js")
    listeners.fetch(event)
    expect(respondWith).toHaveBeenCalledTimes(1)
    expect(await respondWith.mock.calls[0][0]).toMatchObject({ ok: true })
  })

  it("stamps the cache with the build id and deletes old caches", async () => {
    const { listeners, caches, context } = loadWorker("https://kogno.app/sw.js?v=123")
    expect(vm.runInContext("CACHE_NAME", context)).toBe("kogno-v3-123")
    let done: Promise<unknown> = Promise.resolve()
    listeners.activate({ waitUntil: (p: Promise<unknown>) => { done = p } })
    await done
    expect(caches.delete).toHaveBeenCalledWith("kogno-v2")
    expect(caches.delete).toHaveBeenCalledWith("kogno-v3")
  })
})

describe("service worker notification URLs", () => {
  it("opens same-origin paths only", () => {
    const { context } = loadWorker()
    const safePath = (u: unknown) => vm.runInContext("safePath", context)(u)
    expect(safePath("/notes/quick?event=a&open=1")).toBe("/notes/quick?event=a&open=1")
    expect(safePath("//evil.com/x")).toBe("/notes")
    expect(safePath("https://evil.com")).toBe("/notes")
    expect(safePath("/\\evil.com")).toBe("/notes")
    expect(safePath("/\t/evil.com")).toBe("/notes")
    expect(safePath("javascript:alert(1)")).toBe("/notes")
    expect(safePath(undefined)).toBe("/notes")
  })
})
