import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ token: vi.fn(), workspace: vi.fn(), note: vi.fn() }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    mcpOAuthToken: { findFirst: m.token },
    workspace: { findUnique: m.workspace },
    note: { findFirst: m.note },
  },
}))

import { getOnboardingStatus, onboardingStatus } from "@/server/services/onboarding"

beforeEach(() => {
  m.token.mockReset().mockResolvedValue(null)
  m.workspace.mockReset().mockResolvedValue({ contextApiKey: null })
  m.note.mockReset().mockResolvedValue(null)
  vi.stubEnv("MCP_PUBLIC_URL", "https://kogno.example/")
})
afterEach(() => vi.unstubAllEnvs())

describe("onboarding (L12)", () => {
  it("lists the three steps in order and is complete only when all are done", () => {
    expect(onboardingStatus({ claude: true, note: false, agenda: true })).toEqual({
      steps: [{ id: "claude", done: true }, { id: "note", done: false }, { id: "agenda", done: true }],
      complete: false,
    })
    expect(onboardingStatus({ claude: true, note: true, agenda: true }).complete).toBe(true)
  })

  it("a new workspace has nothing done and gets the connector URL", async () => {
    const s = await getOnboardingStatus("w1")
    expect(s.steps.every((x) => !x.done)).toBe(true)
    expect(s.connectorUrl).toBe("https://kogno.example/mcp")
  })

  it("reads notes written by the user only: minutes for the note, drafts for the agenda", async () => {
    m.note.mockImplementation(({ where }) => Promise.resolve(where.isDraft ? null : { id: "n1" }))
    const s = await getOnboardingStatus("w1")
    expect(s.steps.map((x) => x.done)).toEqual([false, true, false])
    for (const [arg] of m.note.mock.calls) expect(arg.where).toMatchObject({ workspaceId: "w1", source: "human" })
  })

  it("an MCP token or a context key counts as connected; complete hides the URL", async () => {
    m.workspace.mockResolvedValue({ contextApiKey: "k" })
    expect((await getOnboardingStatus("w1")).steps[0].done).toBe(true)
    m.workspace.mockResolvedValue({ contextApiKey: null })
    m.token.mockResolvedValue({ id: "t" })
    m.note.mockResolvedValue({ id: "n" })
    const s = await getOnboardingStatus("w1")
    expect(s.complete).toBe(true)
    expect(s.connectorUrl).toBeUndefined()
  })
})
