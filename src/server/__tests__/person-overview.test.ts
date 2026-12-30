import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  personFindFirst: vi.fn(),
  taskFindMany: vi.fn(),
  noteFindMany: vi.fn(),
  noteCount: vi.fn(),
  noteFindFirst: vi.fn(),
  ppFindMany: vi.fn(),
  groupBy: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    person: { findFirst: m.personFindFirst },
    task: { findMany: m.taskFindMany },
    note: { findMany: m.noteFindMany, count: m.noteCount, findFirst: m.noteFindFirst },
    projectPerson: { findMany: m.ppFindMany },
    taskPostponement: { groupBy: m.groupBy },
  },
}))

import { getPersonOverview, summaryLine } from "@/server/services/person-overview"

beforeEach(() => {
  vi.clearAllMocks()
  m.personFindFirst.mockResolvedValue({ id: "p1" })
  m.noteCount.mockResolvedValue(17)
  m.noteFindFirst.mockResolvedValue(null)
  m.ppFindMany.mockResolvedValue([])
  m.groupBy.mockResolvedValue([])
})

describe("person overview (PPL-02)", () => {
  it("splits I owe (mine, not follow-ups) from Waiting on (their follow-ups), scoped to the workspace", async () => {
    m.taskFindMany
      .mockResolvedValueOnce([{ id: "t1", title: "Send power of attorney", postponements: [{ kind: "POSTPONED" }] }])
      .mockResolvedValueOnce([{ id: "f1", title: "Certificate", assigneePersonId: "p1", postponements: [] }])
      .mockResolvedValueOnce([])
    m.noteFindMany
      .mockResolvedValueOnce([{ id: "n1", title: "Meeting", date: new Date("2026-09-09"), time: null, bodyMd: "## Summary\n- Appeal deadline; ask for the certificate", body: null, meetingRecords: [] }])
      .mockResolvedValueOnce([])
    m.groupBy.mockResolvedValue([{ taskId: "f1", _count: { _all: 2 } }])

    const o = await getPersonOverview("ws1", "p1", new Date("2026-10-06T10:00:00Z"))

    const [owe, waiting, done] = m.taskFindMany.mock.calls.map((c) => c[0].where)
    expect(owe).toMatchObject({ workspaceId: "ws1", status: "NOT_DONE", assigneePersonId: null, source: "human" })
    expect(owe.OR).toEqual([{ people: { some: { personId: "p1" } } }, { note: { people: { some: { personId: "p1" } } } }])
    expect(waiting).toMatchObject({ workspaceId: "ws1", assigneePersonId: "p1", status: "NOT_DONE" })
    expect(done).toMatchObject({ workspaceId: "ws1", status: "DONE" })
    expect(o.iOwe[0]).toMatchObject({ id: "t1", postponedCount: 1 })
    expect(o.waitingOn[0]).toMatchObject({ id: "f1", snoozedCount: 2 })
    expect(o.meetings.total).toBe(17)
    expect(o.meetings.recent[0].summary).toBe("Appeal deadline; ask for the certificate")
  })

  it("prefers Gemini's summary and checks the person belongs to the workspace", async () => {
    m.taskFindMany.mockResolvedValue([])
    m.noteFindMany.mockResolvedValueOnce([{ id: "n1", title: "M", date: null, time: null, bodyMd: "body", body: null, meetingRecords: [{ summary: "Homologation in Italy under way." }] }]).mockResolvedValueOnce([])
    const o = await getPersonOverview("ws1", "p1")
    expect(o.meetings.recent[0].summary).toBe("Homologation in Italy under way.")
    m.personFindFirst.mockResolvedValueOnce(null)
    await expect(getPersonOverview("ws1", "zz")).rejects.toMatchObject({ status: 404 })
    expect(m.personFindFirst.mock.calls.at(-1)![0].where).toEqual({ id: "zz", workspaceId: "ws1" })
  })

  it("summaryLine takes the first real line, trimmed", () => {
    expect(summaryLine("# Notes\n\n**Prazo** do recurso")).toBe("Prazo do recurso")
    expect(summaryLine("x".repeat(200))!.length).toBe(140)
    expect(summaryLine("")).toBeNull()
  })
})
