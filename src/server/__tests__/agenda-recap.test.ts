import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ noteFindFirst: vi.fn(), noteUpdate: vi.fn(), taskFindMany: vi.fn(), recapMeeting: vi.fn() }))
vi.mock("@/lib/prisma", () => ({
  prisma: { note: { findFirst: m.noteFindFirst, update: m.noteUpdate }, task: { findMany: m.taskFindMany } },
}))
vi.mock("@/lib/agenda-recap-ai", () => ({ recapMeeting: m.recapMeeting }))
vi.mock("@/server/services/workspace-day", () => ({ workspaceToday: async () => "2026-11-02" }))

import { getAgendaRecap } from "@/server/services/agenda-recap"

const normal = { project: { sensitivity: "NORMAL", parent: null } }
const agenda = { isDraft: true, date: new Date("2026-11-05T00:00:00Z"), people: [{ personId: "p1" }], projects: [{ projectId: "pr1", ...normal }] }
const updatedAt = new Date("2026-10-29T12:00:00Z")
const prev = {
  id: "n0", title: "Video-conferência", date: new Date("2026-10-29T00:00:00Z"), body: null,
  bodyMd: "Ficou combinado testar a venda mensal antes da nova versão.", updatedAt, recapText: null, recapAt: null, projects: [normal], meetingRecords: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  m.taskFindMany.mockResolvedValue([{ id: "t1", title: "Testar venda" }])
  m.recapMeeting.mockResolvedValue("Combinaram testar a venda mensal.")
})

describe("getAgendaRecap (NOT-30)", () => {
  it("recaps the last meeting with the same people and stores it without touching updatedAt", async () => {
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce(prev)
    const r = await getAgendaRecap("ws1", "a1")
    expect(m.noteFindFirst.mock.calls[1][0].where).toMatchObject({ workspaceId: "ws1", isDraft: false, people: { some: { personId: { in: ["p1"] } } } })
    expect(r).toEqual({ noteId: "n0", title: "Video-conferência", date: "2026-10-29", text: "Combinaram testar a venda mensal.", openTasks: [{ id: "t1", title: "Testar venda" }] })
    expect(m.noteUpdate.mock.calls[0][0].data).toEqual({ recapText: "Combinaram testar a venda mensal.", recapAt: updatedAt, updatedAt })
  })

  it("falls back to the same project when there is no meeting with those people", async () => {
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce(null).mockResolvedValueOnce(prev)
    await getAgendaRecap("ws1", "a1")
    expect(m.noteFindFirst.mock.calls[2][0].where).toMatchObject({ projects: { some: { projectId: { in: ["pr1"] } } } })
  })

  it("reuses the stored recap until the note changes", async () => {
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce({ ...prev, recapText: "Guardado.", recapAt: updatedAt })
    expect((await getAgendaRecap("ws1", "a1"))?.text).toBe("Guardado.")
    expect(m.recapMeeting).not.toHaveBeenCalled()
  })

  it("redoes it when the note was edited after the recap", async () => {
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce({ ...prev, recapText: "Velho.", recapAt: new Date("2026-10-01T00:00:00Z") })
    expect((await getAgendaRecap("ws1", "a1"))?.text).toBe("Combinaram testar a venda mensal.")
  })

  it("never sends a restricted note to the model", async () => {
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce({ ...prev, projects: [{ project: { sensitivity: "NORMAL", parent: { sensitivity: "RESTRICTED" } } }] })
    expect(await getAgendaRecap("ws1", "a1")).toBeNull()
    expect(m.recapMeeting).not.toHaveBeenCalled()
  })

  it("no box for finished notes, no previous meeting, or nothing to recap", async () => {
    m.noteFindFirst.mockResolvedValueOnce({ ...agenda, isDraft: false })
    expect(await getAgendaRecap("ws1", "a1")).toBeNull()
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    expect(await getAgendaRecap("ws1", "a1")).toBeNull()
    m.noteFindFirst.mockResolvedValueOnce(agenda).mockResolvedValueOnce({ ...prev, bodyMd: "curto" })
    expect(await getAgendaRecap("ws1", "a1")).toBeNull()
    expect(m.recapMeeting).not.toHaveBeenCalled()
  })
})
