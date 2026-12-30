import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ create: vi.fn(), join: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { waitlistEntry: { create: m.create } } }))
const redirect = vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`) })
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u) }))
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }) }))

import { joinWaitlist, normaliseWaitlistEmail } from "@/server/services/waitlist"
import { joinWaitlistAction } from "@/app/actions/waitlist"
import { resetRateLimits } from "@/server/rate-limit"

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

beforeEach(() => {
  m.create.mockReset().mockResolvedValue({})
  redirect.mockClear()
  resetRateLimits()
  vi.stubEnv("FEATURE_PUBLIC_SITE", "true")
  vi.stubEnv("FEATURE_CLOUD_PLANS", "true")
})
afterEach(() => vi.unstubAllEnvs())

describe("joinWaitlist (L10)", () => {
  it("normalises the address and refuses what isn't one", () => {
    expect(normaliseWaitlistEmail("  Ana@Example.COM ")).toBe("ana@example.com")
    for (const bad of ["", "ana", "ana@", "a b@c.d", `${"x".repeat(250)}@e.com`, null]) expect(normaliseWaitlistEmail(bad)).toBeNull()
  })
  it("stores the email, a trimmed use case capped at 500 chars, and the source", async () => {
    expect(await joinWaitlist({ email: "Ana@example.com", useCase: ` ${"y".repeat(600)} `, source: "landing" })).toBe("joined")
    const data = m.create.mock.calls[0][0].data
    expect(data).toMatchObject({ email: "ana@example.com", source: "landing" })
    expect(data.useCase).toHaveLength(500)
  })
  it("joining twice gives the same answer; other errors still surface", async () => {
    m.create.mockRejectedValueOnce(Object.assign(new Error("unique"), { code: "P2002" }))
    expect(await joinWaitlist({ email: "ana@example.com" })).toBe("joined")
    m.create.mockRejectedValueOnce(new Error("db down"))
    await expect(joinWaitlist({ email: "ana@example.com" })).rejects.toThrow("db down")
  })
  it("an invalid address never reaches the database", async () => {
    expect(await joinWaitlist({ email: "nope" })).toBe("invalid")
    expect(m.create).not.toHaveBeenCalled()
  })
})

describe("joinWaitlistAction", () => {
  it("redirects back to the form with the result", async () => {
    await expect(joinWaitlistAction(form({ email: "ana@example.com", source: "landing" }))).rejects.toThrow("REDIRECT /?waitlist=joined#waitlist")
    await expect(joinWaitlistAction(form({ email: "bad" }))).rejects.toThrow("REDIRECT /?waitlist=invalid#waitlist")
  })
  it("a filled honeypot looks like success and stores nothing", async () => {
    await expect(joinWaitlistAction(form({ email: "bot@example.com", website: "http://spam" }))).rejects.toThrow("waitlist=joined")
    expect(m.create).not.toHaveBeenCalled()
  })
  it("5 sign-ups per IP in a row, then the form says to wait (L14)", async () => {
    for (let i = 0; i < 5; i++) await expect(joinWaitlistAction(form({ email: `p${i}@example.com` }))).rejects.toThrow("waitlist=joined")
    await expect(joinWaitlistAction(form({ email: "p6@example.com" }))).rejects.toThrow("REDIRECT /?waitlist=limited#waitlist")
  })
  it("does nothing when the public site is off", async () => {
    vi.stubEnv("FEATURE_PUBLIC_SITE", "")
    await expect(joinWaitlistAction(form({ email: "ana@example.com" }))).rejects.toThrow("REDIRECT /")
    expect(m.create).not.toHaveBeenCalled()
  })
})
