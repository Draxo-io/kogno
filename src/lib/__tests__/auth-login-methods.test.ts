import { afterEach, describe, expect, it, vi } from "vitest"

// Stand-in Prisma client: these tests read the auth configuration only.
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: vi.fn() }, workspace: { upsert: vi.fn() } } }))

async function loadAuth(env: Record<string, string>) {
  vi.resetModules()
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-0123")
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000")
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v)
  return import("../auth")
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("sign-in methods", () => {
  it("leaves Google out when its OAuth client isn't configured", async () => {
    const { auth, isGoogleLoginEnabled } = await loadAuth({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" })
    expect(isGoogleLoginEnabled()).toBe(false)
    const ctx = await auth.$context
    expect(ctx.socialProviders.find((p) => p.id === "google")).toBeUndefined()
  })

  it("offers Google with both client id and secret", async () => {
    const { auth, isGoogleLoginEnabled } = await loadAuth({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })
    expect(isGoogleLoginEnabled()).toBe(true)
    const ctx = await auth.$context
    expect(ctx.socialProviders.find((p) => p.id === "google")).toBeDefined()
  })

  it("offers email sign-in only with SMTP_URL", async () => {
    const off = await loadAuth({ SMTP_URL: "" })
    expect(off.isEmailLoginEnabled()).toBe(false)
    const on = await loadAuth({ SMTP_URL: "console" })
    expect(on.isEmailLoginEnabled()).toBe(true)
  })

  it("registers the magic link endpoints only with SMTP_URL", async () => {
    const off = await loadAuth({ SMTP_URL: "" })
    expect(off.auth.options.plugins?.find((p) => p.id === "magic-link")).toBeUndefined()
    const { auth } = await loadAuth({ SMTP_URL: "console" })
    const plugin = auth.options.plugins?.find((p) => p.id === "magic-link")
    expect(plugin).toBeDefined()
    expect(Object.keys(plugin!.endpoints ?? {})).toEqual(expect.arrayContaining(["signInMagicLink", "magicLinkVerify"]))
  })
})

describe("sendMagicLinkEmail", () => {
  it("emails an allowed address", async () => {
    const { sendMagicLinkEmail, MAGIC_LINK_EXPIRES_IN_SEC } = await loadAuth({ SMTP_URL: "console", ALLOWED_EMAILS: "" })
    const log = vi.spyOn(console, "info").mockImplementation(() => {})
    await sendMagicLinkEmail({ email: "owner@example.com", url: "http://localhost:3000/api/auth/magic-link/verify?token=t" })
    expect(log).toHaveBeenCalledWith(expect.stringContaining("magic-link/verify?token=t"))
    expect(log).toHaveBeenCalledWith(expect.stringContaining(`${MAGIC_LINK_EXPIRES_IN_SEC / 60} minutes`))
  })

  it("sends nothing to an address outside ALLOWED_EMAILS", async () => {
    const { sendMagicLinkEmail } = await loadAuth({ SMTP_URL: "console", ALLOWED_EMAILS: "owner@example.com" })
    const log = vi.spyOn(console, "info").mockImplementation(() => {})
    await expect(
      sendMagicLinkEmail({ email: "stranger@example.com", url: "http://localhost:3000/x" }),
    ).rejects.toMatchObject({ body: { code: "EMAIL_NOT_ALLOWED" } })
    expect(log).not.toHaveBeenCalled()
  })
})
