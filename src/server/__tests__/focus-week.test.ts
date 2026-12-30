import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  projectFindFirst: vi.fn(),
  projectFindMany: vi.fn(),
  blockFindMany: vi.fn(),
  blockFindFirst: vi.fn(),
  blockCount: vi.fn(),
  blockCreate: vi.fn(),
  blockUpdate: vi.fn(),
  blockDeleteMany: vi.fn(),
  log: vi.fn(),
  taskFindFirst: vi.fn(),
  entryFindMany: vi.fn(),
  entryUpdate: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    project: { findFirst: m.projectFindFirst, findMany: m.projectFindMany },
    task: { findFirst: m.taskFindFirst },
    timeEntry: { findMany: m.entryFindMany, update: m.entryUpdate },
    focusBlock: { findMany: m.blockFindMany, findFirst: m.blockFindFirst, count: m.blockCount, create: m.blockCreate, update: m.blockUpdate, deleteMany: m.blockDeleteMany },
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.log }))
vi.mock("@/server/services/workspace-day", () => ({ workspaceToday: async () => "2026-12-11" }))

import { actOnBlock, activeBlock, copyPreviousWeek, settleForgottenRuns, setQuota, setWorked, weekPlan } from "@/server/services/focus"

const D = (d: string) => new Date(`${d}T00:00:00Z`)

beforeEach(() => {
  vi.resetAllMocks()
  m.projectFindFirst.mockResolvedValue({ id: "p1", name: "Acme" })
  m.blockFindMany.mockResolvedValue([])
  m.entryFindMany.mockResolvedValue([])
})

describe("week plan (FOC-04)", () => {
  it("a quota is one FOCUS block per project and day, with no start time", async () => {
    m.blockFindMany.mockResolvedValueOnce([])
    await setQuota("ws", { projectId: "p1", day: "2026-12-14", minutes: 90 })
    expect(m.blockCreate).toHaveBeenCalledWith({ data: { workspaceId: "ws", projectId: "p1", day: D("2026-12-14"), plannedMinutes: 90 } })

    m.blockFindMany.mockResolvedValueOnce([{ id: "b1", workedSeconds: 0, runningSince: null }])
    await setQuota("ws", { projectId: "p1", day: "2026-12-14", minutes: 60 })
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b1" }, data: { plannedMinutes: 60, startTime: null } })
  })

  it("0 removes the quota, unless time was logged on it", async () => {
    m.blockFindMany.mockResolvedValueOnce([{ id: "b1", workedSeconds: 0, runningSince: null }])
    await setQuota("ws", { projectId: "p1", day: "2026-12-14", minutes: 0 })
    expect(m.blockDeleteMany).toHaveBeenCalledWith({ where: { id: { in: ["b1"] } } })

    m.blockFindMany.mockResolvedValueOnce([{ id: "b2", workedSeconds: 600, runningSince: null }])
    await expect(setQuota("ws", { projectId: "p1", day: "2026-12-14", minutes: 0 })).rejects.toThrow(/already logged/)
  })

  it("copy last week: same weekdays, planned days stay", async () => {
    m.blockFindMany.mockResolvedValueOnce([
      { projectId: "p1", day: D("2026-12-07"), plannedMinutes: 90 },
      { projectId: "p1", day: D("2026-12-09"), plannedMinutes: 30 },
    ])
    m.blockCount.mockResolvedValueOnce(0).mockResolvedValueOnce(1)
    const res = await copyPreviousWeek("ws", { week: "2026-12-16" })
    expect(res).toEqual({ week: "2026-12-14", copied: 1 })
    expect(m.blockCreate).toHaveBeenCalledWith({ data: { workspaceId: "ws", projectId: "p1", day: D("2026-12-14"), plannedMinutes: 90 } })
  })

  it("the grid: a row per goal, quotas by day, the goal's weekly pace", async () => {
    m.projectFindMany.mockResolvedValueOnce([{ id: "p1", name: "Jurídico", parentId: null, parent: null, focusMinutes: 120, focusUnit: "MONTH", reviewEvery: null, focusMode: "RESERVED" }])
    m.blockFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: "b1", projectId: "p1", day: D("2026-12-11"), plannedMinutes: 30, workedSeconds: 900, runningSince: null, project: { id: "p1", name: "Jurídico", parent: null } },
      { id: "b2", projectId: "p9", day: D("2026-12-12"), plannedMinutes: 15, workedSeconds: 0, runningSince: null, project: { id: "p9", name: "IMI", parent: { name: "Imóveis" } } },
    ])
    m.blockCount.mockResolvedValueOnce(0)
    const plan = await weekPlan("ws")
    expect(plan.week).toBe("2026-12-07")
    expect(plan.days).toHaveLength(7)
    expect(plan.rows[0]).toMatchObject({ project: { name: "Jurídico" }, goal: { mode: "RESERVED" }, asked: 28, planned: 30, bank: null, quotas: { "2026-12-11": { minutes: 30, worked: 15, done: false } } })
    expect(plan.rows[1]).toMatchObject({ project: { name: "Imóveis › IMI" }, goal: null, planned: 15 })
    expect(plan.previousWeekPlanned).toBe(false)
  })

  it("minutes by hand add to the quota and never go below zero", async () => {
    m.blockFindFirst.mockResolvedValue({ id: "b1", workspaceId: "ws", status: "PLANNED", workedSeconds: 300, runningSince: null })
    m.blockFindMany.mockResolvedValue([])
    await actOnBlock("ws", "b1", { action: "add_minutes", minutes: 15 }).catch(() => {})
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b1" }, data: { workedSeconds: 1200, status: "ACTIVE" } })
    await actOnBlock("ws", "b1", { action: "add_minutes", minutes: -30 }).catch(() => {})
    expect(m.blockUpdate).toHaveBeenLastCalledWith({ where: { id: "b1" }, data: { workedSeconds: 0 } })
    await expect(actOnBlock("ws", "b1", { action: "add_minutes", minutes: 0 })).rejects.toThrow(/minutes/)
  })
})

describe("hours to meet and corrections (FOC-05)", () => {
  it("the grid shows the hours bank: what Monday and Tuesday missed spreads over the days left", async () => {
    m.projectFindMany.mockResolvedValueOnce([{ id: "p2", name: "Finanças", parentId: null, parent: null, focusMinutes: 30, focusUnit: "DAY", reviewEvery: null, focusMode: null }])
    const q = (id: string, day: string, worked: number) => ({ id, projectId: "p2", day: D(day), plannedMinutes: 30, workedSeconds: worked * 60, runningSince: null, status: "ACTIVE", project: { id: "p2", name: "Finanças", parent: null } })
    const blocks = [q("a", "2026-12-07", 40), q("b", "2026-12-08", 0), q("c", "2026-12-09", 0), q("d", "2026-12-10", 0), q("e", "2026-12-11", 0)]
    m.blockFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce(blocks).mockResolvedValueOnce(blocks)
    m.blockCount.mockResolvedValueOnce(0)
    const plan = await weekPlan("ws", { today: "2026-12-09" })
    expect(plan.rows[0].goal?.mode).toBe("HOURS")
    expect(plan.rows[0].bank).toEqual({ balance: 20, until: "2026-12-13" })
    expect(plan.rows[0].quotas["2026-12-09"].extra).toBe(7)
    expect(plan.rows[0].quotas["2026-12-11"].extra).toBe(6)
  })

  it("set_worked replaces the time and stops a run", async () => {
    m.blockFindFirst.mockResolvedValue({ id: "b1", workspaceId: "ws", status: "ACTIVE", workedSeconds: 56460, runningSince: new Date(Date.now() - 60_000), plannedMinutes: 30 })
    await actOnBlock("ws", "b1", { action: "set_worked", minutes: 40 }).catch(() => {})
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b1" }, data: { workedSeconds: 2400, runningSince: null, aliveAt: null, status: "ACTIVE" } })
    // Back to 0: the block is as if never started.
    await actOnBlock("ws", "b1", { action: "set_worked", minutes: 0 }).catch(() => {})
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b1" }, data: { workedSeconds: 0, runningSince: null, aliveAt: null, status: "PLANNED" } })
    await expect(actOnBlock("ws", "b1", { action: "set_worked", minutes: 17 * 60 })).rejects.toThrow(/16 h/)
  })

  it("a past day's time is corrected from the grid; a future day can't be", async () => {
    m.blockFindMany.mockResolvedValueOnce([{ id: "b1", runningSince: null, status: "ACTIVE", workedSeconds: 56460 }, { id: "b2", runningSince: null, status: "DONE", workedSeconds: 600 }])
    await setWorked("ws", { projectId: "p1", day: "2026-12-10", minutes: 40 })
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b1" }, data: { workedSeconds: 2400, runningSince: null, aliveAt: null, status: "ACTIVE" } })
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b2" }, data: { workedSeconds: 0, runningSince: null, aliveAt: null } })
    await expect(setWorked("ws", { projectId: "p1", day: "2026-12-12", minutes: 40 })).rejects.toThrow(/hasn't come/)
  })

  it("a forgotten timer pauses at the moment it asked 'still working?'", async () => {
    const started = new Date("2026-12-15T10:00:00Z")
    m.blockFindMany.mockResolvedValueOnce([{ id: "b1", runningSince: started, aliveAt: null, plannedMinutes: 30, workedSeconds: 0 }])
    await settleForgottenRuns("ws", new Date("2026-12-16T02:00:00Z"))
    expect(m.blockUpdate).toHaveBeenCalledWith({ where: { id: "b1" }, data: { workedSeconds: 90 * 60, runningSince: null, aliveAt: null } })
  })

  it("not before the question has waited half an hour", async () => {
    m.blockFindMany.mockResolvedValueOnce([{ id: "b1", runningSince: new Date("2026-12-15T10:00:00Z"), aliveAt: null, plannedMinutes: 30, workedSeconds: 0 }])
    await settleForgottenRuns("ws", new Date("2026-12-15T11:50:00Z"))
    expect(m.blockUpdate).not.toHaveBeenCalled()
  })
})

describe("active block (focus pill)", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    id: "b1", projectId: "p1", day: D("2026-12-11"), startTime: null, plannedMinutes: 60, kind: "FOCUS", status: "ACTIVE",
    runningSince: new Date("2026-12-11T10:00:00Z"), workedSeconds: 600, currentTaskId: "t1", sessionNotes: null, noteId: null, endedAt: null,
    project: { id: "p1", name: "Empreendedorismo", parent: null }, ...over,
  })

  it("the running block comes first, with the task being worked on", async () => {
    m.blockFindFirst.mockResolvedValueOnce(row())
    m.taskFindFirst.mockResolvedValueOnce({ id: "t1", title: "Rever proposta" })
    const b = await activeBlock("ws", { today: "2026-12-11" })
    expect(b?.running).toBe(true)
    expect(b?.currentTask).toEqual({ id: "t1", title: "Rever proposta" })
    expect(m.blockFindFirst.mock.calls[0][0].where).toEqual({ workspaceId: "ws", runningSince: { not: null } })
  })

  it("else a block paused today; null when nothing is under way", async () => {
    m.blockFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(row({ runningSince: null, currentTaskId: null }))
    const b = await activeBlock("ws", { today: "2026-12-11" })
    expect(b?.running).toBe(false)
    expect(m.blockFindFirst.mock.calls[1][0].where).toEqual({ workspaceId: "ws", status: "ACTIVE", day: D("2026-12-11") })

    m.blockFindFirst.mockResolvedValue(null)
    expect(await activeBlock("ws", { today: "2026-12-11" })).toBeNull()
  })
})
