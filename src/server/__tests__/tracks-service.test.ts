import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  trackFindFirst: vi.fn(), trackCount: vi.fn(), trackUpdate: vi.fn(),
  taskFindMany: vi.fn(), taskUpdate: vi.fn(), projectFindFirst: vi.fn(), transaction: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    track: { findFirst: m.trackFindFirst, count: m.trackCount, update: m.trackUpdate },
    task: { findMany: m.taskFindMany, update: m.taskUpdate },
    project: { findFirst: m.projectFindFirst },
    $transaction: m.transaction,
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: vi.fn() }))
vi.mock("@/server/services/workspace-day", () => ({ workspaceToday: async () => "2026-12-11" }))

import { getTrack, hiddenTrackSteps, updateTrack } from "@/server/services/tracks"
import { forecastFinish } from "@/lib/tracks"

const track = (over: Record<string, unknown> = {}) => ({
  id: "t1", workspaceId: "ws", name: "IA para PM", shortName: "IA", goal: null, status: "ACTIVE", projectId: "p1",
  pausedAt: null, createdVia: "MCP", project: { id: "p1", name: "Carreira", parent: null }, ...over,
})
const step = (id: string, order: number, status = "NOT_DONE", estimateMinutes: number | null = 45) =>
  ({ id, title: `Step ${order}`, status, trackOrder: order, estimateMinutes, archivedAt: null })

beforeEach(() => {
  vi.resetAllMocks()
  m.transaction.mockImplementation(async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : null))
  m.taskUpdate.mockImplementation(async (a) => a)
})

describe("tracks without dates (TRK-02)", () => {
  it("the forecast is the minutes left at the goal's pace, weekdays only", () => {
    expect(forecastFinish(300, 150, "2026-12-11")).toBe("2026-12-25") // 2 weeks
    expect(forecastFinish(300, null, "2026-12-11")).toBeNull()
    expect(forecastFinish(0, 150, "2026-12-11")).toBe("2026-12-11")
  })

  it("a track gets its project goal's pace, shared by the active tracks under it", async () => {
    m.trackFindFirst.mockResolvedValue(track())
    m.taskFindMany.mockResolvedValue([step("a", 1, "DONE"), step("b", 2), step("c", 3, "NOT_DONE", null)])
    m.projectFindFirst.mockResolvedValue({ id: "p1", name: "Carreira", focusMinutes: 30, focusUnit: "DAY", parentId: null })
    m.trackCount.mockResolvedValue(2)
    const t = await getTrack("ws", "t1")
    expect(t.nextStep).toMatchObject({ taskId: "b", order: 2 })
    expect(t.minutesLeft).toBe(45 + 30) // no estimate counts 30
    expect(t.pace).toEqual({ goalProject: { id: "p1", name: "Carreira" }, perWeek: 75, sharedBy: 2 })
    expect(t.forecastEnd).toBe("2026-12-18") // 75 min at 75 a week
    expect(t.steps[0]).not.toHaveProperty("date")
  })

  it("without a goal there is no forecast", async () => {
    m.trackFindFirst.mockResolvedValue(track({ projectId: "p2", project: { id: "p2", name: "Auto-conhecimento", parent: null } }))
    m.taskFindMany.mockResolvedValue([step("b", 1)])
    m.projectFindFirst.mockResolvedValue({ id: "p2", name: "Auto-conhecimento", focusMinutes: null, focusUnit: null, parentId: null })
    const t = await getTrack("ws", "t1")
    expect(t.pace).toBeNull()
    expect(t.forecastEnd).toBeNull()
  })

  it("only the next open step of an active track shows; a paused track shows none", async () => {
    m.taskFindMany.mockResolvedValue([
      { id: "a2", trackId: "A", trackOrder: 2, track: { status: "ACTIVE" } },
      { id: "b1", trackId: "B", trackOrder: 1, track: { status: "PAUSED" } },
      { id: "a3", trackId: "A", trackOrder: 3, track: { status: "ACTIVE" } },
    ])
    expect(await hiddenTrackSteps("ws")).toEqual(["b1", "a3"])
  })

  it("reorder only swaps the order numbers, never a date", async () => {
    m.trackFindFirst.mockResolvedValue(track())
    m.taskFindMany.mockResolvedValueOnce([
      { id: "a", trackOrder: 1, status: "DONE" }, { id: "b", trackOrder: 2, status: "NOT_DONE" }, { id: "c", trackOrder: 3, status: "NOT_DONE" },
    ]).mockResolvedValue([])
    m.projectFindFirst.mockResolvedValue(null)
    await updateTrack("ws", "t1", { reorder: ["c", "b"] })
    expect(m.taskUpdate.mock.calls.map((c) => c[0])).toEqual([
      { where: { id: "c" }, data: { trackOrder: 2 } },
      { where: { id: "b" }, data: { trackOrder: 3 } },
    ])
  })
})
