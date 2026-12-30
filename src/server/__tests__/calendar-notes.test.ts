import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  noteFindFirst: vi.fn(),
  createNote: vi.fn(),
  updateNote: vi.fn(),
  findOrCreate: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({ prisma: { note: { findFirst: m.noteFindFirst } } }))
vi.mock("@/lib/workspace-guard", () => ({ assertOwned: async (_ws: string, _k: string, ids: string[]) => ids }))
vi.mock("../services/project-leaf", () => ({ leafProjectIds: async (_ws: string, ids: string[]) => ids }))
vi.mock("../services/notes", () => ({ createNote: m.createNote, updateNote: m.updateNote }))
vi.mock("../services/attachments", () => ({ attachCalendarFiles: vi.fn() }))
vi.mock("../services/people", () => ({ findOrCreatePersonByEmail: m.findOrCreate }))

import { saveCalendarNote } from "../services/calendar-notes"

describe("saveCalendarNote (NOT-24)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.noteFindFirst.mockResolvedValue(null)
    m.createNote.mockResolvedValue({ note: { id: "n1", title: "Draxo", isDraft: false } })
  })

  it("puts every attendee in People and leaves the body blank", async () => {
    m.findOrCreate.mockResolvedValue({ person: { id: "p-new" }, created: true })
    await saveCalendarNote("ws", {
      eventId: "ev1", title: "Draxo", personIds: ["p1"],
      attendees: [{ email: "cris@gmail.com", displayName: "Cris" }],
    })
    expect(m.findOrCreate).toHaveBeenCalledWith("ws", "cris@gmail.com", expect.any(Function))
    const input = m.createNote.mock.calls[0][1]
    expect(input.personIds).toEqual(["p1", "p-new"])
    expect(input.bodyMd).toBeUndefined()
  })

  it("does not link a person twice", async () => {
    m.findOrCreate.mockResolvedValue({ person: { id: "p1" }, created: false })
    await saveCalendarNote("ws", { eventId: "ev1", personIds: ["p1"], attendees: [{ email: "a@x.pt" }] }, { asAgenda: true })
    expect(m.createNote.mock.calls[0][1].personIds).toEqual(["p1"])
  })

  it("a quick note's body is just its text", async () => {
    await saveCalendarNote("ws", { eventId: "ev1", text: "  combinado  " })
    expect(m.createNote.mock.calls[0][1].bodyMd).toBe("combinado")
  })
})
