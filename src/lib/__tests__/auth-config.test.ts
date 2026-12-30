import { beforeAll, describe, expect, it, vi } from "vitest"

// The Better Auth instance is built with a stand-in Prisma client: these tests
// only read its configuration, nothing reaches a database.
const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  workspace: { upsert: vi.fn() },
}))
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }))

type Provider = {
  id: string
  createAuthorizationURL: (args: {
    state: string
    codeVerifier: string
    redirectURI: string
    scopes?: string[]
  }) => Promise<URL>
}

let google: Provider
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let hooks: any

beforeAll(async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "test-client-id")
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret")
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-0123")
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000")
  const { auth } = await import("../auth")
  const ctx = await auth.$context
  google = ctx.socialProviders.find((p) => p.id === "google") as unknown as Provider
  hooks = auth.options.databaseHooks
})

async function authorizationScopes(scopes?: string[]) {
  const url = await google.createAuthorizationURL({
    state: "state",
    codeVerifier: "verifier-verifier-verifier-verifier-verifier-1234",
    redirectURI: "http://localhost:3000/api/auth/callback/google",
    scopes,
  })
  return { url, scopes: (url.searchParams.get("scope") ?? "").split(" ").sort() }
}

describe("Google sign-in configuration", () => {
  it("asks only for identity scopes at sign-in, offline, merging earlier grants", async () => {
    const { url, scopes } = await authorizationScopes()
    expect([...new Set(scopes)]).toEqual(["email", "openid", "profile"])
    expect(url.searchParams.get("access_type")).toBe("offline")
    expect(url.searchParams.get("include_granted_scopes")).toBe("true")
    expect(url.searchParams.get("prompt")).toContain("consent")
  })

  it("adds a feature's scopes when an integration is turned on", async () => {
    const { scopesForFeature } = await import("../google-scopes")
    const { scopes } = await authorizationScopes(scopesForFeature("calendar"))
    expect(scopes).toContain("https://www.googleapis.com/auth/calendar.readonly")
    expect(scopes).not.toContain("https://www.googleapis.com/auth/drive.readonly")
  })
})

describe("ALLOWED_EMAILS in the auth hooks", () => {
  it("refuses sign-up for an email outside the list", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com")
    await expect(hooks.user.create.before({ email: "stranger@example.com" })).rejects.toMatchObject({
      body: { code: "EMAIL_NOT_ALLOWED" },
    })
    expect(await hooks.user.create.before({ email: "Owner@Example.com" })).toBeUndefined()
  })

  it("refuses a session for an existing user outside the list", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com")
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: "old-user@example.com" })
    await expect(hooks.session.create.before({ userId: "u1" })).rejects.toMatchObject({
      body: { code: "EMAIL_NOT_ALLOWED" },
    })
    prismaMock.user.findUnique.mockResolvedValueOnce({ email: "owner@example.com" })
    expect(await hooks.session.create.before({ userId: "u2" })).toBeUndefined()
  })

  it("lets everyone in when the list is unset", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "")
    expect(await hooks.user.create.before({ email: "anyone@example.com" })).toBeUndefined()
  })

  it("creates the workspace of a new user", async () => {
    await hooks.user.create.after({ id: "new-user" })
    expect(prismaMock.workspace.upsert).toHaveBeenCalledWith({
      where: { userId: "new-user" },
      create: { userId: "new-user" },
      update: {},
    })
  })
})
