import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ queryRaw: vi.fn(), executeRaw: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: m.queryRaw, $executeRaw: m.executeRaw } }))

import { checkRateLimit, rateLimit, rateLimitStore, resetRateLimits, takeToken } from "../rate-limit"

describe("token bucket", () => {
  beforeEach(() => resetRateLimits())

  it("allows a burst, then refuses until tokens refill", () => {
    const rule = { capacity: 2, refillPerSec: 1 }
    const t = 1_000_000
    expect(takeToken("k", rule, t).ok).toBe(true)
    expect(takeToken("k", rule, t).ok).toBe(true)
    const refused = takeToken("k", rule, t)
    expect(refused).toEqual({ ok: false, retryAfterSec: 1 })
    expect(takeToken("k", rule, t + 1000).ok).toBe(true)
  })

  it("keeps workspaces and actions apart", async () => {
    const t = 1_000_000
    for (let i = 0; i < 3; i++) expect(await rateLimit("ws1", "embedAll", t)).toBeNull()
    expect((await rateLimit("ws1", "embedAll", t))?.status).toBe(429)
    expect(await rateLimit("ws2", "embedAll", t)).toBeNull()
    expect(await rateLimit("ws1", "notesSearch", t)).toBeNull()
  })

  it("answers 429 with Retry-After and a clear message", async () => {
    const t = 1_000_000
    for (let i = 0; i < 3; i++) await rateLimit("ws1", "meetingsSync", t)
    const res = (await rateLimit("ws1", "meetingsSync", t))!
    expect(res.status).toBe(429)
    expect(res.headers.get("Retry-After")).toBe("120")
    expect((await res.json()).error).toMatch(/Too many requests\. Try again in 120 seconds\./)
  })
})

describe("shared buckets in Postgres (L14)", () => {
  beforeEach(() => {
    resetRateLimits()
    m.queryRaw.mockReset(); m.executeRaw.mockReset().mockReturnValue(Promise.resolve(0))
    vi.stubEnv("RATE_LIMIT_STORE", "postgres")
  })
  afterEach(() => vi.unstubAllEnvs())

  it("Postgres outside tests, memory in tests or when asked", () => {
    expect(rateLimitStore({ NODE_ENV: "production" })).toBe("postgres")
    expect(rateLimitStore({ NODE_ENV: "test" })).toBe("memory")
    expect(rateLimitStore({ NODE_ENV: "production", RATE_LIMIT_STORE: "memory" })).toBe("memory")
  })

  it("one upsert per request; the database says whether a token was left", async () => {
    m.queryRaw.mockResolvedValueOnce([{ tokens: 2, allowed: true }]).mockResolvedValueOnce([{ tokens: 0.5, allowed: false }])
    expect(await checkRateLimit("ws1", "embedAll")).toEqual({ ok: true, retryAfterSec: 0 })
    // 0.5 token short at one a minute: 30 s.
    expect(await checkRateLimit("ws1", "embedAll")).toEqual({ ok: false, retryAfterSec: 30 })
    const [strings, key, start] = m.queryRaw.mock.calls[0]
    expect(strings.join("?")).toContain('ON CONFLICT ("key") DO UPDATE')
    expect(key).toBe("embedAll:ws1")
    expect(start).toBe(2)
  })

  it("falls back to the in-memory bucket when the database fails", async () => {
    m.queryRaw.mockRejectedValue(new Error("db down"))
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const t = 1_000_000
    for (let i = 0; i < 3; i++) expect((await checkRateLimit("ws1", "embedAll", t)).ok).toBe(true)
    expect((await checkRateLimit("ws1", "embedAll", t)).ok).toBe(false)
    spy.mockRestore()
  })
})
