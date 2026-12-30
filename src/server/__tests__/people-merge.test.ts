import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => {
  const fn = () => vi.fn()
  return {
    personFindFirst: fn(), personUpdate: fn(),
    notePersonFindMany: fn(), notePersonUpdate: fn(), notePersonDelete: fn(),
    projectPersonFindMany: fn(), projectPersonUpdate: fn(), projectPersonDelete: fn(),
    taskPersonFindMany: fn(), taskPersonUpdate: fn(), taskPersonDelete: fn(),
    taskUpdateMany: fn(), noteExtractUpdateMany: fn(),
    logJournalEntry: fn(),
    transaction: fn(),
  }
})

const tx = {
  person: { findFirst: m.personFindFirst, update: m.personUpdate },
  notePerson: { findMany: m.notePersonFindMany, update: m.notePersonUpdate, delete: m.notePersonDelete },
  projectPerson: { findMany: m.projectPersonFindMany, update: m.projectPersonUpdate, delete: m.projectPersonDelete },
  taskPerson: { findMany: m.taskPersonFindMany, update: m.taskPersonUpdate, delete: m.taskPersonDelete },
  task: { updateMany: m.taskUpdateMany },
  noteExtract: { updateMany: m.noteExtractUpdateMany },
}

vi.mock("@/lib/prisma", () => ({
  prisma: {
    person: { findFirst: m.personFindFirst },
    $transaction: m.transaction,
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))

import { mergePeople } from "@/server/services/people-merge"

const winner = { id: "w", name: "Ana Silva", email: "ana@x.com", phone: null, emails: [], phones: [], isFavorite: false }
const loser = { id: "l", name: "Ana S.", email: null, phone: "+351 912 345 678", emails: [], phones: [], isFavorite: true }

beforeEach(() => {
  vi.clearAllMocks()
  m.transaction.mockImplementation(async (fn: (t: typeof tx) => unknown) => fn(tx))
  m.personFindFirst.mockImplementation(async ({ where }) => (where.id === "w" ? winner : where.id === "l" ? loser : null))
  m.notePersonFindMany.mockImplementation(async ({ where }) => (where.personId === "l" ? [{ noteId: "n1" }, { noteId: "n2" }] : [{ noteId: "n2" }]))
  m.projectPersonFindMany.mockResolvedValue([])
  m.taskPersonFindMany.mockImplementation(async ({ where }) => (where.personId === "l" ? [{ taskId: "t1" }] : []))
  m.taskUpdateMany.mockResolvedValue({ count: 2 })
  m.noteExtractUpdateMany.mockResolvedValue({ count: 0 })
})

describe("mergePeople (fix 5)", () => {
  it("moves the follow-ups the loser delivers to the winner, inside the transaction", async () => {
    await mergePeople("ws1", "w", "l")
    expect(m.transaction).toHaveBeenCalledTimes(1)
    expect(m.taskUpdateMany).toHaveBeenCalledWith({ where: { workspaceId: "ws1", assigneePersonId: "l" }, data: { assigneePersonId: "w" } })
  })

  it("reassigns the links (dropping ones the winner has), archives the loser, journals both", async () => {
    await mergePeople("ws1", "w", "l")
    expect(m.notePersonUpdate).toHaveBeenCalledWith({ where: { noteId_personId: { noteId: "n1", personId: "l" } }, data: { personId: "w" } })
    expect(m.notePersonDelete).toHaveBeenCalledWith({ where: { noteId_personId: { noteId: "n2", personId: "l" } } })
    expect(m.taskPersonUpdate).toHaveBeenCalledTimes(1)
    expect(m.personUpdate).toHaveBeenCalledWith({ where: { id: "l" }, data: { archivedAt: expect.any(Date) } })
    const winnerUpdate = m.personUpdate.mock.calls.find((c) => c[0].where.id === "w")![0].data
    expect(winnerUpdate).toMatchObject({ phone: "+351 912 345 678", isFavorite: true })

    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "EDITED", "PERSON", "w",
      expect.objectContaining({ action: "merged", loserId: "l", moved: expect.objectContaining({ followUps: 2, notes: 2, tasks: 1 }) }), tx)
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "ARCHIVED", "PERSON", "l", expect.objectContaining({ reason: "merged", mergedInto: "w" }), tx)
  })

  it("a failure half-way propagates (the transaction rolls back) and nothing is journaled outside it", async () => {
    m.taskUpdateMany.mockRejectedValueOnce(new Error("db down"))
    await expect(mergePeople("ws1", "w", "l")).rejects.toThrow("db down")
    expect(m.logJournalEntry).not.toHaveBeenCalled()
  })

  it("refuses a self-merge, and people outside the workspace or archived", async () => {
    await expect(mergePeople("ws1", "w", "w")).rejects.toThrow(/invalid_ids/)
    await expect(mergePeople("ws1", "w", "zzz")).rejects.toThrow(/not_found/)
    expect(m.personFindFirst.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null })
    expect(m.transaction).not.toHaveBeenCalled()
  })
})
