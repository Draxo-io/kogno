import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  wsFind: vi.fn(), wsUpdate: vi.fn(), wsFindMany: vi.fn(), tokens: vi.fn(), userDelete: vi.fn(), waitlistDelete: vi.fn(), tx: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    workspace: { findUnique: m.wsFind, update: m.wsUpdate, findMany: m.wsFindMany },
    mcpOAuthToken: { updateMany: m.tokens },
    user: { delete: m.userDelete },
    waitlistEntry: { deleteMany: m.waitlistDelete },
    $transaction: m.tx,
  },
}))

import { cancelAccountDeletion, deletionGraceDays, getDeletionState, purgeDate, purgeDueAccounts, requestAccountDeletion } from "@/server/services/account-deletion"

const NOW = new Date("2026-10-19T10:00:00Z")
const fetchMock = vi.fn(async () => new Response(""))

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset()
  m.tx.mockImplementation(async (ops: unknown[]) => ops)
  m.wsUpdate.mockImplementation((a) => ({ op: "ws.update", ...a }))
  m.tokens.mockImplementation((a) => ({ op: "tokens.revoke", ...a }))
  m.userDelete.mockImplementation((a) => ({ op: "user.delete", ...a }))
  m.waitlistDelete.mockImplementation((a) => ({ op: "waitlist.delete", ...a }))
  fetchMock.mockClear()
  vi.stubGlobal("fetch", fetchMock)
  vi.stubEnv("ACCOUNT_DELETION_GRACE_DAYS", "")
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe("account deletion (L13)", () => {
  it("grace period: 30 days by default, ACCOUNT_DELETION_GRACE_DAYS overrides, nonsense falls back", () => {
    expect(deletionGraceDays()).toBe(30)
    vi.stubEnv("ACCOUNT_DELETION_GRACE_DAYS", "0")
    expect(deletionGraceDays()).toBe(0)
    vi.stubEnv("ACCOUNT_DELETION_GRACE_DAYS", "-3")
    expect(deletionGraceDays()).toBe(30)
    expect(purgeDate(NOW, 30).toISOString()).toBe("2026-11-18T10:00:00.000Z")
  })

  it("refuses without the account's email typed", async () => {
    m.wsFind.mockResolvedValue({ deletionRequestedAt: null, user: { email: "ana@example.com" } })
    await expect(requestAccountDeletion("w1", "someone@example.com", NOW)).rejects.toMatchObject({ status: 400 })
    await expect(requestAccountDeletion("w1", undefined, NOW)).rejects.toMatchObject({ status: 400 })
    expect(m.tx).not.toHaveBeenCalled()
  })

  it("a request stamps the workspace, drops the context key and revokes every MCP token", async () => {
    m.wsFind.mockResolvedValue({ deletionRequestedAt: null, user: { email: "Ana@Example.com" } })
    const s = await requestAccountDeletion("w1", " ana@example.com ", NOW)
    expect(s).toEqual({ requestedAt: NOW.toISOString(), purgeAt: "2026-11-18T10:00:00.000Z" })
    const [ops] = m.tx.mock.calls[0]
    expect(ops).toEqual([
      expect.objectContaining({ op: "ws.update", where: { id: "w1" }, data: { deletionRequestedAt: NOW, contextApiKey: null } }),
      expect.objectContaining({ op: "tokens.revoke", where: { workspaceId: "w1", revokedAt: null }, data: { revokedAt: NOW } }),
    ])
  })

  it("asking twice keeps the first date; cancel clears it", async () => {
    const first = new Date("2026-10-01T00:00:00Z")
    m.wsFind.mockResolvedValue({ deletionRequestedAt: first, user: { email: "ana@example.com" } })
    expect((await requestAccountDeletion("w1", "ana@example.com", NOW)).requestedAt).toBe(first.toISOString())
    await cancelAccountDeletion("w1")
    expect(m.wsUpdate).toHaveBeenLastCalledWith({ where: { id: "w1" }, data: { deletionRequestedAt: null } })
  })

  it("getDeletionState is null for a normal workspace", async () => {
    m.wsFind.mockResolvedValue({ deletionRequestedAt: null })
    expect(await getDeletionState("w1")).toBeNull()
  })

  it("purge: only past the grace period; revokes Google, removes the waitlist entry and the user", async () => {
    m.wsFindMany.mockResolvedValue([
      { id: "w1", userId: "u1", user: { email: "Ana@Example.com", accounts: [{ provider: "google", refresh_token: "rt", access_token: "at" }, { provider: "email", refresh_token: null, access_token: null }] } },
    ])
    expect(await purgeDueAccounts(NOW, 30)).toEqual({ purged: 1 })
    expect(m.wsFindMany.mock.calls[0][0].where).toEqual({ deletionRequestedAt: { not: null, lte: new Date("2026-09-19T10:00:00Z") } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("https://oauth2.googleapis.com/revoke")
    const [ops] = m.tx.mock.calls[0]
    expect(ops).toEqual([
      expect.objectContaining({ op: "waitlist.delete", where: { email: "ana@example.com" } }),
      expect.objectContaining({ op: "user.delete", where: { id: "u1" } }),
    ])
  })

  it("a failing Google revoke doesn't stop the purge", async () => {
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    m.wsFindMany.mockResolvedValue([{ id: "w1", userId: "u1", user: { email: null, accounts: [{ provider: "google", refresh_token: "rt", access_token: null }] } }])
    expect(await purgeDueAccounts(NOW, 0)).toEqual({ purged: 1 })
    expect(m.tx.mock.calls[0][0]).toEqual([expect.objectContaining({ op: "user.delete" })])
  })
})
