import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  getSession: vi.fn(),
  workspaceFindUnique: vi.fn(),
}))
vi.mock("react", () => ({ cache: <T,>(fn: T) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("../auth", () => ({ auth: { api: { getSession: m.getSession } } }))
vi.mock("../prisma", () => ({ prisma: { workspace: { findUnique: m.workspaceFindUnique } } }))

import { getOptionalSession } from "../session"

const result = (email: string) => ({
  user: { id: "u1", email, name: "U", image: null },
  session: { expiresAt: new Date("2030-01-01T00:00:00Z") },
})

describe("getOptionalSession and ALLOWED_EMAILS", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.workspaceFindUnique.mockResolvedValue({ id: "ws1" })
  })
  afterEach(() => vi.unstubAllEnvs())

  it("drops an existing session whose email is no longer allowed", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com")
    m.getSession.mockResolvedValue(result("stranger@example.com"))
    expect(await getOptionalSession()).toBeNull()
    expect(m.workspaceFindUnique).not.toHaveBeenCalled()
  })

  it("keeps an allowed session", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com")
    m.getSession.mockResolvedValue(result("Owner@example.com"))
    expect((await getOptionalSession())?.user.workspaceId).toBe("ws1")
  })

  it("is open without ALLOWED_EMAILS", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "")
    m.getSession.mockResolvedValue(result("anyone@example.com"))
    expect((await getOptionalSession())?.user.workspaceId).toBe("ws1")
  })
})
