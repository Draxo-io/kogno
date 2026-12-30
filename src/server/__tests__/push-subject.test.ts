import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("web-push", () => ({ default: {} }))

import { vapidSubject } from "@/server/services/push"

beforeEach(() => {
  for (const k of ["VAPID_SUBJECT", "PUSH_CONTACT", "APP_URL", "BETTER_AUTH_URL", "AUTH_URL"]) vi.stubEnv(k, "")
})
afterEach(() => vi.unstubAllEnvs())

describe("vapidSubject", () => {
  it("uses the instance hostname, without port", () => {
    vi.stubEnv("APP_URL", "https://notes.example.com:8443")
    expect(vapidSubject()).toBe("mailto:admin@notes.example.com")
  })
  it("localhost by default", () => {
    expect(vapidSubject()).toBe("mailto:admin@localhost")
  })
  it("PUSH_CONTACT, then VAPID_SUBJECT, win", () => {
    vi.stubEnv("PUSH_CONTACT", "me@x.io")
    expect(vapidSubject()).toBe("mailto:me@x.io")
    vi.stubEnv("VAPID_SUBJECT", "https://x.io")
    expect(vapidSubject()).toBe("https://x.io")
  })
})
