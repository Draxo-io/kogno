import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  taskCreate: vi.fn(),
  taskFindFirst: vi.fn(),
  taskUpdate: vi.fn(),
  noteCreate: vi.fn(),
  noteFindFirst: vi.fn(),
  noteUpdate: vi.fn(),
  personUpdateMany: vi.fn(),
  projectPersonFindMany: vi.fn(),
  postponementCreate: vi.fn(),
  ownedFindMany: vi.fn(),
  logJournalEntry: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: { create: m.taskCreate, findFirst: m.taskFindFirst, update: m.taskUpdate, findMany: m.ownedFindMany },
    note: { create: m.noteCreate, findFirst: m.noteFindFirst, update: m.noteUpdate, findMany: m.ownedFindMany },
    person: { updateMany: m.personUpdateMany, findMany: m.ownedFindMany },
    project: { findMany: m.ownedFindMany },
    projectPerson: { findMany: m.projectPersonFindMany },
    taskPostponement: { create: m.postponementCreate },
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))

import { createTask, updateTask } from "@/server/services/tasks"
import { createNote, updateNote } from "@/server/services/notes"

beforeEach(() => {
  vi.clearAllMocks()
  // assertOwned: every id asked for belongs to the workspace
  m.ownedFindMany.mockImplementation(async ({ where }) => (where.id?.in ?? []).map((id: string) => ({ id })))
  m.taskCreate.mockImplementation(async ({ data }) => ({ id: "t1", ...data, projects: [], people: [] }))
  m.noteCreate.mockImplementation(async ({ data }) => ({ id: "n1", ...data, projects: [], people: [] }))
  m.projectPersonFindMany.mockResolvedValue([])
})

describe("createTask", () => {
  it("sets source, stores dates at midnight UTC and journals the creation", async () => {
    await createTask("ws1", { title: "Call Ana", dueDate: "2026-10-07", scheduledDate: "2026-10-06T12:00:00.000Z", source: "human" })

    const data = m.taskCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ workspaceId: "ws1", title: "Call Ana", source: "human", priority: "NONE" })
    expect(data.dueDate.toISOString()).toBe("2026-10-07T00:00:00.000Z")
    expect(data.scheduledDate.toISOString()).toBe("2026-10-06T00:00:00.000Z")
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "CREATED", "TASK", "t1", { title: "Call Ana" })
  })

  it("defaults to source 'human' and records a non-human source in the journal", async () => {
    await createTask("ws1", { title: "A" })
    expect(m.taskCreate.mock.calls[0][0].data.source).toBe("human")

    await createTask("ws1", { title: "B", source: "agent" })
    expect(m.taskCreate.mock.calls[1][0].data.source).toBe("agent")
    expect(m.logJournalEntry.mock.calls[1][4]).toMatchObject({ title: "B", source: "agent" })
  })

  it("TSK-20: a description becomes the first comment, signed by who created the task", async () => {
    await createTask("ws1", { title: "A", description: "  Read clause 4  " })
    const data = m.taskCreate.mock.calls[0][0].data
    expect(data.description).toBeUndefined()
    expect(data.comments).toEqual({ create: { text: "Read clause 4", author: "me" } })

    await createTask("ws1", { title: "B", description: "From Claude", createdVia: "MCP" })
    expect(m.taskCreate.mock.calls[1][0].data.comments).toEqual({ create: { text: "From Claude", author: "claude" } })

    await createTask("ws1", { title: "C", description: "   " })
    expect(m.taskCreate.mock.calls[2][0].data.comments).toBeUndefined()
  })

  it("rejects relation ids from another workspace before writing", async () => {
    m.ownedFindMany.mockResolvedValueOnce([]) // project lookup finds nothing in ws1
    await expect(createTask("ws1", { title: "X", projectIds: ["foreign"] })).rejects.toThrow(/project/)
    expect(m.taskCreate).not.toHaveBeenCalled()
  })
})

describe("updateTask", () => {
  it("writes the same midnight-UTC convention on update", async () => {
    m.taskFindFirst.mockResolvedValueOnce({ id: "t1", workspaceId: "ws1", title: "A", status: "NOT_DONE", scheduledDate: null, routineId: null })
    m.taskUpdate.mockImplementation(async ({ data }) => ({ id: "t1", title: "A", ...data, projects: [], people: [] }))

    await updateTask("ws1", "t1", { dueDate: "2026-10-09" })

    expect(m.taskUpdate.mock.calls[0][0].data.dueDate.toISOString()).toBe("2026-10-09T00:00:00.000Z")
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "EDITED", "TASK", "t1", { title: "A" })
  })
})

describe("updateTask · TSK-20", () => {
  it("adds a sent description as a new comment and never writes the old column", async () => {
    m.taskFindFirst.mockResolvedValueOnce({ id: "t1", workspaceId: "ws1", title: "A", status: "NOT_DONE", scheduledDate: null, routineId: null })
    m.taskUpdate.mockImplementation(async ({ data }) => ({ id: "t1", title: "A", ...data, projects: [], people: [] }))
    await updateTask("ws1", "t1", { description: "Called Ana", createdVia: "MCP" })
    const data = m.taskUpdate.mock.calls[0][0].data
    expect(data.description).toBeUndefined()
    expect(data.comments).toEqual({ create: { text: "Called Ana", author: "claude" } })
  })
})

describe("createNote", () => {
  it("sets source, journals, promotes linked people and leaves embeddedAt null", async () => {
    await createNote("ws1", { title: "Sync", bodyMd: "hello", personIds: ["p1"], source: "agent" }, { journalMeta: { origin: "mcp" } })

    const data = m.noteCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ workspaceId: "ws1", title: "Sync", bodyMd: "hello", source: "agent", embeddedAt: null, isDraft: false })
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "CREATED", "NOTE", "n1", { title: "Sync", source: "agent", origin: "mcp" }, expect.anything())
    expect(m.personUpdateMany).toHaveBeenCalledWith({ where: { id: { in: ["p1"] }, workspaceId: "ws1" }, data: { isFavorite: true } })
  })

  it("never stores a legacy JSON body: it is converted to bodyMd (NOT-20)", async () => {
    const legacy = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hi", marks: [{ type: "bold" }] }] }] }
    await createNote("ws1", { title: "Old client", body: legacy })
    const data = m.noteCreate.mock.calls[0][0].data
    expect(data.bodyMd).toBe("**hi**")
    expect(data).not.toHaveProperty("body")
  })

  it("defaults to source 'human'", async () => {
    await createNote("ws1", { title: "Mine" })
    expect(m.noteCreate.mock.calls[0][0].data.source).toBe("human")
  })

  it("idempotency twin: only an active note with the same body and source", async () => {
    m.noteFindFirst.mockResolvedValueOnce(null)
    await createNote("ws1", { title: "Sync", bodyMd: "v2", source: "agent" }, { idempotencyWindowMs: 10_000 })
    expect(m.noteFindFirst.mock.calls[0][0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null, title: "Sync", bodyMd: "v2", source: "agent" })
    expect(m.noteCreate).toHaveBeenCalledTimes(1)
  })
})

describe("updateNote and embeddings", () => {
  const stored = { id: "n1", workspaceId: "ws1", title: "T", bodyMd: "old", isDraft: false }

  beforeEach(() => {
    m.noteUpdate.mockImplementation(async ({ data }) => ({ ...stored, ...data, projects: [], people: [] }))
  })

  it("resets embeddedAt when the body changes", async () => {
    m.noteFindFirst.mockResolvedValueOnce(stored)
    await updateNote("ws1", "n1", { bodyMd: "new text" })
    expect(m.noteUpdate.mock.calls[0][0].data).toMatchObject({ bodyMd: "new text", embeddedAt: null })
  })

  it("resets embeddedAt when the title changes or a draft is published", async () => {
    m.noteFindFirst.mockResolvedValueOnce(stored)
    await updateNote("ws1", "n1", { title: "Renamed" })
    expect(m.noteUpdate.mock.calls[0][0].data.embeddedAt).toBeNull()

    m.noteFindFirst.mockResolvedValueOnce({ ...stored, isDraft: true })
    await updateNote("ws1", "n1", { isDraft: false })
    expect(m.noteUpdate.mock.calls[1][0].data.embeddedAt).toBeNull()
  })

  it("resets embeddedAt when the linked projects change (UNI-06), not when re-sent unchanged", async () => {
    m.noteFindFirst.mockResolvedValueOnce({ ...stored, projects: [{ projectId: "p1" }] })
    await updateNote("ws1", "n1", { projectIds: ["p1", "p2"] })
    expect(m.noteUpdate.mock.calls[0][0].data.embeddedAt).toBeNull()

    m.noteFindFirst.mockResolvedValueOnce({ ...stored, projects: [{ projectId: "p1" }] })
    await updateNote("ws1", "n1", { projectIds: ["p1"] })
    expect(m.noteUpdate.mock.calls[1][0].data).not.toHaveProperty("embeddedAt")
  })

  it("keeps embeddedAt for edits that do not touch the embedded text", async () => {
    m.noteFindFirst.mockResolvedValueOnce(stored)
    await updateNote("ws1", "n1", { time: "10:00" })
    expect(m.noteUpdate.mock.calls[0][0].data).not.toHaveProperty("embeddedAt")
  })

  it("converts a legacy JSON body on update and never writes body", async () => {
    m.noteFindFirst.mockResolvedValueOnce(stored)
    await updateNote("ws1", "n1", { body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "new" }] }] } })
    const data = m.noteUpdate.mock.calls[0][0].data
    expect(data).toMatchObject({ bodyMd: "new", embeddedAt: null })
    expect(data).not.toHaveProperty("body")
  })

  it("skips a save that only re-sends the stored body", async () => {
    m.noteFindFirst.mockResolvedValueOnce(stored).mockResolvedValueOnce({ ...stored, projects: [], people: [] })
    await updateNote("ws1", "n1", { bodyMd: "old" })
    expect(m.noteUpdate).not.toHaveBeenCalled()
    expect(m.logJournalEntry).not.toHaveBeenCalled()
  })
})
