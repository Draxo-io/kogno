import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  findMany: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: { journalEntry: { findMany: m.findMany, update: m.update, create: m.create } },
}))

import { logJournalEntry } from "@/lib/journal"

beforeEach(() => {
  vi.clearAllMocks()
  m.findMany.mockResolvedValue([])
})

describe("logJournalEntry (fix 6)", () => {
  it("never folds an entry that carries an action: each worked-on / postponed is its own event", async () => {
    await logJournalEntry("ws1", "EDITED", "TASK", "t1", { title: "A", action: "worked_on", nextDate: "2026-10-06" })
    expect(m.findMany).not.toHaveBeenCalled()
    expect(m.update).not.toHaveBeenCalled()
    expect(m.create).toHaveBeenCalledWith({ data: expect.objectContaining({ eventType: "EDITED", entityId: "t1", metadata: expect.objectContaining({ action: "worked_on" }) }) })
  })

  it("a plain edit does not overwrite an earlier action entry of the same day", async () => {
    m.findMany.mockResolvedValue([{ id: "j1", metadata: { title: "A", action: "postponed" } }])
    await logJournalEntry("ws1", "EDITED", "TASK", "t1", { title: "A" })
    expect(m.update).not.toHaveBeenCalled()
    expect(m.create).toHaveBeenCalledTimes(1)
  })

  it("folds plain edits into one entry per entity per (UTC) day", async () => {
    m.findMany.mockResolvedValue([{ id: "j1", metadata: { title: "A", action: "starred" } }, { id: "j2", metadata: { title: "A" } }])
    await logJournalEntry("ws1", "EDITED", "TASK", "t1", { title: "A2" })
    expect(m.update).toHaveBeenCalledWith({ where: { id: "j2" }, data: expect.objectContaining({ metadata: { title: "A2" } }) })
    expect(m.create).not.toHaveBeenCalled()
    const where = m.findMany.mock.calls[0][0].where
    expect(where).toMatchObject({ workspaceId: "ws1", eventType: "EDITED", entityType: "TASK", entityId: "t1" })
    expect(where.date.gte.toISOString()).toMatch(/T00:00:00\.000Z$/)
  })

  it("other event types are always created", async () => {
    await logJournalEntry("ws1", "COMPLETED", "TASK", "t1", { title: "A" })
    expect(m.findMany).not.toHaveBeenCalled()
    expect(m.create).toHaveBeenCalledTimes(1)
  })
})
