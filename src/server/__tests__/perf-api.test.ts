import { beforeEach, describe, expect, it, vi } from "vitest"

// Performance pass: the API shapes the lists depend on (lite notes, the
// default task window, grouped counters, related lookups, picker views).

const m = vi.hoisted(() => ({
  noteFindMany: vi.fn(),
  noteFindFirst: vi.fn(),
  taskFindMany: vi.fn(),
  groupBy: vi.fn(),
  personFindMany: vi.fn(),
  projectFindMany: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    note: { findMany: m.noteFindMany, findFirst: m.noteFindFirst },
    task: { findMany: m.taskFindMany },
    taskPostponement: { groupBy: m.groupBy },
    person: { findMany: m.personFindMany },
    project: { findMany: m.projectFindMany },
  },
}))
vi.mock("@/lib/session", () => ({ getWorkspaceId: async () => "ws1" }))
vi.mock("@/lib/journal", () => ({ logJournalEntry: vi.fn() }))
vi.mock("@/server/services/tracks", () => ({ hiddenTrackSteps: async () => [] }))

import { NextRequest } from "next/server"
import { GET as getNotes } from "@/app/api/notes/route"
import { GET as getTasks } from "@/app/api/tasks/route"
import { GET as getRelatedNotes } from "@/app/api/notes/related/route"
import { GET as getRelatedTasks } from "@/app/api/tasks/related/route"
import { GET as getPeople } from "@/app/api/people/route"
import { GET as getProjects } from "@/app/api/projects/route"
import { parseIds, RELATED_LIMIT } from "@/server/services/related"

const req = (url: string) => new NextRequest(`http://app${url}`)

beforeEach(() => {
  vi.clearAllMocks()
  m.noteFindMany.mockResolvedValue([])
  m.taskFindMany.mockResolvedValue([])
  m.groupBy.mockResolvedValue([])
  m.personFindMany.mockResolvedValue([])
  m.projectFindMany.mockResolvedValue([])
})

describe("GET /api/notes (lite list)", () => {
  it("selects no body, bodyMd or annotations, and only active notes by default", async () => {
    await getNotes(req("/api/notes"))
    const arg = m.noteFindMany.mock.calls[0][0]
    expect(arg.include).toBeUndefined()
    expect(arg.select.body).toBeUndefined()
    expect(arg.select.bodyMd).toBeUndefined()
    expect(arg.select.annotations).toBeUndefined()
    expect(arg.select.people.select.person.select).toEqual({ id: true, name: true, threeLetterCode: true, avatarUrl: true })
    expect(arg.select.projects.select.project.select).toMatchObject({ id: true, name: true, parent: { select: { id: true, name: true } } })
    expect(arg.select._count.select.meetingRecords).toBe(true)
    expect(arg.where).toMatchObject({ workspaceId: "ws1", archivedAt: null })
  })

  it("?archived=true loads only the archived ones; ?take caps the list", async () => {
    await getNotes(req("/api/notes?archived=true&take=12"))
    const arg = m.noteFindMany.mock.calls[0][0]
    expect(arg.where.archivedAt).toEqual({ not: null })
    expect(arg.take).toBe(12)
  })
})

describe("GET /api/tasks", () => {
  it("by default: open tasks plus the ones done in the last 14 days", async () => {
    const before = Date.now()
    await getTasks(req("/api/tasks"))
    const arg = m.taskFindMany.mock.calls[0][0]
    expect(arg.where.workspaceId).toBe("ws1")
    expect(arg.where.status).toBeUndefined()
    const window = arg.where.AND[0].OR
    expect(window[0]).toEqual({ status: "NOT_DONE" })
    const since = window[1].completedAt.gte as Date
    expect(window[1].status).toBe("DONE")
    expect(before - since.getTime()).toBeGreaterThanOrEqual(14 * 86_400_000 - 1000)
    expect(before - since.getTime()).toBeLessThan(14 * 86_400_000 + 5000)
    expect(arg.take).toBeUndefined()
  })

  it("?status=DONE&take=200: every done task, most recent first, capped", async () => {
    await getTasks(req("/api/tasks?status=DONE&take=200"))
    const arg = m.taskFindMany.mock.calls[0][0]
    expect(arg.where.status).toBe("DONE")
    expect(arg.where.AND).toEqual([])
    expect(arg.take).toBe(200)
    expect(arg.orderBy[0]).toEqual({ completedAt: { sort: "desc", nulls: "last" } })
  })

  it("selects the routine as { id, title } and counts postponements with one groupBy", async () => {
    m.taskFindMany.mockResolvedValueOnce([{ id: "t1", title: "A" }, { id: "t2", title: "B" }])
    m.groupBy.mockResolvedValueOnce([
      { taskId: "t1", kind: "WORKED", _count: { _all: 2 } },
      { taskId: "t1", kind: "POSTPONED", _count: { _all: 3 } },
    ])
    const res = await getTasks(req("/api/tasks"))
    const arg = m.taskFindMany.mock.calls[0][0]
    expect(arg.include.routine).toEqual({ select: { id: true, title: true } })
    expect(arg.include.postponements).toBeUndefined()
    expect(m.groupBy.mock.calls[0][0]).toMatchObject({ by: ["taskId", "kind"], where: { workspaceId: "ws1", taskId: { in: ["t1", "t2"] } } })
    expect(await res.json()).toEqual([
      { id: "t1", title: "A", workedCount: 2, postponedCount: 3, replannedCount: 0 },
      { id: "t2", title: "B", workedCount: 0, postponedCount: 0, replannedCount: 0 },
    ])
  })

  it("keeps the person filter next to the done window (AND, not one OR overwriting the other)", async () => {
    await getTasks(req("/api/tasks?personId=p1&doneDays=30"))
    const arg = m.taskFindMany.mock.calls[0][0]
    expect(arg.where.AND).toHaveLength(2)
    expect(arg.where.AND[1].OR[0]).toEqual({ people: { some: { personId: "p1" } } })
    const since = arg.where.AND[0].OR[1].completedAt.gte as Date
    expect(Date.now() - since.getTime()).toBeGreaterThanOrEqual(30 * 86_400_000 - 1000)
  })
})

describe("GET /api/tasks?until= (HOME-01 Today)", () => {
  it("only open tasks whose board day (scheduled, else due) is on or before the day", async () => {
    await getTasks(req("/api/tasks?until=2026-10-07"))
    const where = m.taskFindMany.mock.calls[0][0].where
    expect(where).toMatchObject({ workspaceId: "ws1", archivedAt: null, status: "NOT_DONE" })
    const day = new Date("2026-10-07T00:00:00.000Z")
    expect(where.AND).toEqual([{ OR: [{ scheduledDate: { lte: day } }, { scheduledDate: null, dueDate: { lte: day } }] }])
  })

  it("ignores a malformed day (the default window)", async () => {
    await getTasks(req("/api/tasks?until=tomorrow"))
    const where = m.taskFindMany.mock.calls[0][0].where
    expect(where.status).toBeUndefined()
    expect(JSON.stringify(where.AND)).toContain("completedAt")
  })
})

describe("related notes / tasks (one query each)", () => {
  it("parses id lists", () => {
    expect(parseIds("a, b,,a")).toEqual(["a", "b"])
    expect(parseIds(null)).toEqual([])
  })

  it("GET /api/notes/related: every project and person in one query, the note left out, at most 20", async () => {
    await getRelatedNotes(req("/api/notes/related?noteId=n1&projectIds=pr1,pr2&personIds=p1"))
    expect(m.noteFindMany).toHaveBeenCalledTimes(1)
    const arg = m.noteFindMany.mock.calls[0][0]
    expect(arg.where).toMatchObject({ workspaceId: "ws1", archivedAt: null, isDraft: false, id: { notIn: ["n1"] } })
    expect(arg.where.OR).toEqual([
      { projects: { some: { projectId: { in: ["pr1", "pr2"] } } } },
      { people: { some: { personId: { in: ["p1"] } } } },
    ])
    expect(arg.select).toEqual({ id: true, title: true, date: true, isDraft: true })
    expect(arg.take).toBe(RELATED_LIMIT)
  })

  it("GET /api/notes/related?noteId= uses the note's own links (workspace-scoped)", async () => {
    m.noteFindFirst.mockResolvedValueOnce({ projects: [{ projectId: "pr9" }], people: [] })
    await getRelatedNotes(req("/api/notes/related?noteId=n1"))
    expect(m.noteFindFirst.mock.calls[0][0].where).toEqual({ id: "n1", workspaceId: "ws1" })
    expect(m.noteFindMany.mock.calls[0][0].where.OR).toEqual([{ projects: { some: { projectId: { in: ["pr9"] } } } }])
  })

  it("GET /api/tasks/related: open tasks, lite, excluded ids, at most 20; nothing to relate → no query", async () => {
    await getRelatedTasks(req("/api/tasks/related?projectIds=pr1&personIds=p1&excludeIds=t1"))
    const arg = m.taskFindMany.mock.calls[0][0]
    expect(arg.where).toMatchObject({ workspaceId: "ws1", archivedAt: null, status: "NOT_DONE", id: { notIn: ["t1"] } })
    expect(arg.where.AND[0].OR).toHaveLength(4)
    expect(arg.select).toEqual({ id: true, title: true, status: true, priority: true })
    expect(arg.take).toBe(RELATED_LIMIT)

    m.taskFindMany.mockClear()
    const res = await getRelatedTasks(req("/api/tasks/related?projectIds=&personIds="))
    expect(await res.json()).toEqual([])
    expect(m.taskFindMany).not.toHaveBeenCalled()
  })
})

describe("picker views", () => {
  it("GET /api/people?view=picker selects the picker fields and drops the secondary contacts", async () => {
    m.personFindMany.mockResolvedValueOnce([
      { id: "p1", name: "Ana", threeLetterCode: "ANA", email: "a@x.com", emails: [{ value: "b@x.com" }], phones: null, _count: { notes: 2 } },
    ])
    const res = await getPeople(req("/api/people?view=picker"))
    const arg = m.personFindMany.mock.calls[0][0]
    expect(arg.include).toBeUndefined()
    expect(arg.select.bio).toBeUndefined()
    expect(arg.select._count).toEqual({ select: { notes: true } })
    const [row] = await res.json()
    expect(row).toEqual({ id: "p1", name: "Ana", threeLetterCode: "ANA", email: "a@x.com", _count: { notes: 2 }, possibleDuplicate: false })
  })

  it("GET /api/projects?view=picker selects ids, names, members and child ids only", async () => {
    await getProjects(req("/api/projects?view=picker"))
    const arg = m.projectFindMany.mock.calls[0][0]
    expect(arg.where).toEqual({ workspaceId: "ws1", archivedAt: null })
    expect(arg.select).toEqual({
      id: true, name: true, parentId: true, isFavorite: true,
      people: { select: { personId: true } },
      children: { where: { archivedAt: null }, select: { id: true } },
    })
  })
})
