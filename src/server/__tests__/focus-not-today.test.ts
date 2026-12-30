import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  prisma: {
    focusBlock: { findFirst: vi.fn(), findMany: vi.fn(), delete: vi.fn(), update: vi.fn(), create: vi.fn(), count: vi.fn() },
    task: { findMany: vi.fn(), updateMany: vi.fn() },
    taskPostponement: { deleteMany: vi.fn() },
    project: { findFirst: vi.fn() },
    $transaction: vi.fn(async (l: unknown[]) => l),
  },
  postpone: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({ prisma: m.prisma }))
vi.mock("@/lib/journal", () => ({ logJournalEntry: vi.fn() }))
vi.mock("@/server/services/tasks", () => ({ postpone: m.postpone }))
vi.mock("@/server/services/tracks", () => ({ hiddenTrackSteps: vi.fn(async () => []) }))
vi.mock("@/server/services/workspace-day", () => ({ workspaceToday: vi.fn(async () => "2026-12-28") }))

import { notToday, undoNotToday } from "@/server/services/focus-tasks"

const d = (s: string) => new Date(`${s}T00:00:00Z`)
const block = (o = {}) => ({ id: "b1", projectId: "p1", kind: "FOCUS", status: "PLANNED", workedSeconds: 0, runningSince: null, day: d("2026-12-28"), plannedMinutes: 60, project: { name: "Acme", focusMode: "HOURS" }, ...o })
const task = (id: string, o = {}) => ({ id, title: id, status: "NOT_DONE", dueDate: null, scheduledDate: d("2026-12-28"), starredOn: null, routineId: null, rank: 50, createdAt: d("2026-12-01"), track: null, skippedCount: 0, projects: [{ projectId: "p1", project: { name: "Acme", parentId: null } }], ...o })

/** `later`: the blocks after today. */
function world(b: ReturnType<typeof block>, later: { id: string; projectId: string; day: Date; plannedMinutes: number }[]) {
  m.prisma.focusBlock.findFirst.mockResolvedValue(b)
  m.prisma.focusBlock.findMany.mockImplementation(async (q: { where: { day: unknown } }) => (q.where.day instanceof Date ? [b] : later))
  m.prisma.task.findMany.mockResolvedValue([task("plain"), task("star", { starredOn: d("2026-12-20") })])
}
beforeEach(() => vi.clearAllMocks())

describe("Not today (TDY-02)", () => {
  it("adds the hours to the project's next focus and moves only the tasks that can wait", async () => {
    world(block(), [{ id: "b2", projectId: "p1", day: d("2026-12-30"), plannedMinutes: 45 }])
    const r = await notToday("ws1", "b1")
    expect(r).toMatchObject({ to: "2026-12-30", moved: 1, urgent: 1, undo: { added: 60, minutes: 60 } })
    expect(m.prisma.focusBlock.delete).toHaveBeenCalledWith({ where: { id: "b1" } })
    expect(m.prisma.focusBlock.update).toHaveBeenCalledWith({ where: { id: "b2" }, data: { plannedMinutes: 105 } })
    expect(m.postpone.mock.calls).toEqual([["ws1", "plain", "2026-12-30"]])
  })

  it("reserved time leaves nothing to make up", async () => {
    world(block({ project: { name: "Acme", focusMode: "RESERVED" } }), [{ id: "b2", projectId: "p1", day: d("2026-12-30"), plannedMinutes: 45 }])
    expect((await notToday("ws1", "b1")).undo.added).toBe(0)
    expect(m.prisma.focusBlock.update).toHaveBeenCalledWith({ where: { id: "b2" }, data: { plannedMinutes: 45 } })
  })

  it("with no other day for the project, the focus itself moves to the next planned weekday", async () => {
    world(block(), [{ id: "x", projectId: "p9", day: d("2026-12-29"), plannedMinutes: 45 }])
    const r = await notToday("ws1", "b1")
    expect(r).toMatchObject({ to: "2026-12-29", undo: { added: null } })
    expect(m.prisma.focusBlock.delete).not.toHaveBeenCalled()
    expect(m.prisma.focusBlock.update).toHaveBeenCalledWith({ where: { id: "b1" }, data: { day: d("2026-12-29") } })
  })

  it("refuses a focus with time on it and a review", async () => {
    world(block({ workedSeconds: 60 }), [])
    await expect(notToday("ws1", "b1")).rejects.toThrow(/time/)
    world(block({ kind: "REVIEW" }), [])
    await expect(notToday("ws1", "b1")).rejects.toThrow(/focus/)
    expect(m.postpone).not.toHaveBeenCalled()
  })

  it("undo takes the minutes back, recreates today's focus and restores the tasks of this workspace", async () => {
    m.prisma.project.findFirst.mockResolvedValue({ id: "p1", name: "Acme" })
    m.prisma.focusBlock.count.mockResolvedValue(0)
    m.prisma.focusBlock.findFirst.mockResolvedValue({ id: "b2", plannedMinutes: 105 })
    await undoNotToday("ws1", { projectId: "p1", from: "2026-12-28", to: "2026-12-30", minutes: 60, added: 60, at: "2026-12-28T10:00:00Z", tasks: [{ id: "plain", scheduledDate: "2026-12-28", dueDate: null, skippedCount: 0 }] })
    expect(m.prisma.focusBlock.update).toHaveBeenCalledWith({ where: { id: "b2" }, data: { plannedMinutes: 45 } })
    expect(m.prisma.focusBlock.create).toHaveBeenCalledWith({ data: { workspaceId: "ws1", projectId: "p1", day: d("2026-12-28"), plannedMinutes: 60 } })
    expect(m.prisma.task.updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "plain", workspaceId: "ws1" }, data: { scheduledDate: d("2026-12-28") } })
    await expect(undoNotToday("ws1", { projectId: "p1", from: "2026-12-27", to: "2026-12-30", minutes: 60, added: 0, at: "2026-12-27T10:00:00Z", tasks: [] })).rejects.toThrow(/over/)
    await expect(undoNotToday("ws1", {})).rejects.toThrow(/undo/)
  })
})
