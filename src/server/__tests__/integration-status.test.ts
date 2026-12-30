import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ upsert: vi.fn(), sync: vi.fn(), findUnique: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { integrationStatus: { upsert: m.upsert, findUnique: m.findUnique } } }))
vi.mock("@/lib/gemini-notes", () => ({ syncGeminiNotes: m.sync }))

import { classifyImportError, INCREMENTAL_MARGIN_MS, planMeetScan, runMeetImport } from "@/server/services/integration-status"

describe("Meet import status (NOT-02)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.upsert.mockResolvedValue({})
  })

  it("classifies the errors the UI can act on", () => {
    expect(classifyImportError("No Google access token")).toBe("no_token")
    expect(classifyImportError("Drive list failed (403): insufficientPermissions")).toBe("scope_missing")
    expect(classifyImportError("Drive list failed (401): …")).toBe("auth")
    expect(classifyImportError("socket hang up")).toBe("other")
  })

  it("records a success with its counts", async () => {
    m.sync.mockResolvedValue({ scanned: 3, created: 1, attached: 1, updated: 0, unchanged: 1, failed: 0, partial: false, items: [] })
    await runMeetImport("ws1")
    const arg = m.upsert.mock.calls[0][0]
    expect(arg.where).toEqual({ workspaceId_integration: { workspaceId: "ws1", integration: "meet" } })
    expect(arg.update).toMatchObject({ lastError: null, lastErrorCode: null, lastResult: { created: 1, attached: 1 } })
  })

  it("records a failure and re-throws it", async () => {
    m.sync.mockRejectedValue(new Error("No Google access token"))
    await expect(runMeetImport("ws1")).rejects.toThrow("No Google access token")
    expect(m.upsert.mock.calls[0][0].update).toMatchObject({ lastError: "No Google access token", lastErrorCode: "no_token" })
  })

  it("plans a full scan without history, after a partial run or once a day; otherwise incremental", () => {
    const now = new Date("2026-10-05T12:00:00.000Z")
    const lastSuccessAt = new Date("2026-10-05T11:50:00.000Z")
    const recentFull = { fullScanAt: "2026-10-05T06:00:00.000Z" }
    expect(planMeetScan(null, now)).toEqual({ full: true, modifiedSince: null })
    expect(planMeetScan({ lastSuccessAt, lastResult: { partial: true, ...recentFull } }, now).full).toBe(true)
    expect(planMeetScan({ lastSuccessAt, lastResult: { fullScanAt: "2026-10-04T11:00:00.000Z" } }, now).full).toBe(true)
    expect(planMeetScan({ lastSuccessAt, lastResult: {} }, now).full).toBe(true)
    expect(planMeetScan({ lastSuccessAt, lastResult: recentFull }, now)).toEqual({
      full: false,
      modifiedSince: new Date(lastSuccessAt.getTime() - INCREMENTAL_MARGIN_MS),
    })
  })

  it("passes the incremental window to the import and keeps the last full-scan time", async () => {
    const lastSuccessAt = new Date(Date.now() - 10 * 60_000)
    const fullScanAt = new Date(Date.now() - 3600_000).toISOString()
    m.findUnique.mockResolvedValueOnce({ lastSuccessAt, lastResult: { fullScanAt } })
    m.sync.mockResolvedValue({ scanned: 0, created: 0, attached: 0, updated: 0, unchanged: 0, failed: 0, partial: false, items: [] })
    await runMeetImport("ws1")
    expect(m.sync.mock.calls[0][1].modifiedSince).toEqual(new Date(lastSuccessAt.getTime() - INCREMENTAL_MARGIN_MS))
    expect(m.upsert.mock.calls[0][0].update.lastResult.fullScanAt).toBe(fullScanAt)
  })
})
