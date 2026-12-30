import { beforeEach, describe, expect, it, vi } from "vitest"

const { updateMany, deleteMany, txFindMany, txCreate, txRoutineFind } = vi.hoisted(() => ({
  updateMany: vi.fn(),
  deleteMany: vi.fn(),
  txFindMany: vi.fn(),
  txCreate: vi.fn(),
  txRoutineFind: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: { updateMany, deleteMany },
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn({
        $executeRaw: vi.fn(),
        routine: { findUnique: txRoutineFind },
        task: { findMany: txFindMany, create: txCreate },
      }),
  },
}))

import { archiveFutureRoutineTasks, generateRoutineTasks } from "@/lib/routine-generator"

beforeEach(() => {
  vi.clearAllMocks()
})

// The 14-day window query (the generator also reads the open tasks first, RTN-02).
const windowQuery = () => txFindMany.mock.calls.find((c) => c[0].where?.scheduledDate?.gte)![0]

describe("archiveFutureRoutineTasks", () => {
  it("soft-deletes future pending tasks, scoped by workspace, and never hard-deletes", async () => {
    updateMany.mockResolvedValue({ count: 3 })
    const now = new Date(2026, 9, 5, 15, 30)

    const res = await archiveFutureRoutineTasks("ws1", "r1", now)

    expect(res).toEqual({ count: 3, archivedAt: now })
    expect(deleteMany).not.toHaveBeenCalled()
    expect(updateMany).toHaveBeenCalledTimes(1)
    const arg = updateMany.mock.calls[0][0]
    expect(arg.data).toEqual({ archivedAt: now })
    expect(arg.where).toMatchObject({
      workspaceId: "ws1",
      routineId: "r1",
      status: "NOT_DONE",
      archivedAt: null,
    })
    // From the start of today, not from "now"
    // From the start of today (the workspace's day, as a midnight-UTC all-day date), not from "now"
    expect(arg.where.scheduledDate.gte).toEqual(new Date(Date.UTC(2026, 9, 5)))
  })
})

describe("generateRoutineTasks dates (independent of the server's zone)", () => {
  it("creates midnight-UTC days from the workspace's day and matches weekdays with UTC getters", async () => {
    txRoutineFind.mockResolvedValue({
      id: "r1", workspaceId: "ws1", title: "Mondays", description: null, priority: "NONE",
      status: "ACTIVE", startDate: new Date(Date.UTC(2026, 0, 5)), endDate: null, repeatType: "WEEKLY",
      repeatInterval: 1, repeatDays: [1], repeatMonthBy: null, projects: [],
    })
    txFindMany.mockResolvedValue([])
    txCreate.mockImplementation(async () => ({ id: `t${txCreate.mock.calls.length}` }))

    // 23:30 UTC on Sunday 4 Oct is already Monday 5 Oct in Lisbon (UTC+1).
    await generateRoutineTasks("r1", { now: new Date(Date.UTC(2026, 9, 4, 23, 30)) })

    const days = txCreate.mock.calls.map((c) => (c[0].data.scheduledDate as Date).toISOString())
    expect(days).toEqual(["2026-10-05T00:00:00.000Z", "2026-10-12T00:00:00.000Z"])
    expect(windowQuery().where).toMatchObject({ workspaceId: "ws1", scheduledDate: { gte: new Date(Date.UTC(2026, 9, 5)) } })
  })
})

describe("generateRoutineTasks after an archive pass", () => {
  it("ignores tasks archived by that pass when checking for existing dates", async () => {
    txRoutineFind.mockResolvedValue({
      id: "r1",
      workspaceId: "ws1",
      title: "Daily",
      description: null,
      priority: "NONE",
      status: "ACTIVE",
      startDate: new Date(2020, 0, 1),
      endDate: null,
      repeatType: "DAILY",
      repeatInterval: 1,
      repeatDays: [],
      repeatMonthBy: null,
      projects: [],
    })
    txFindMany.mockResolvedValue([])
    txCreate.mockImplementation(async () => ({ id: `t${txCreate.mock.calls.length}` }))
    const since = new Date()

    const created = await generateRoutineTasks("r1", { ignoreArchivedSince: since })

    expect(created).toHaveLength(14)
    expect(windowQuery().where.OR).toEqual([
      { archivedAt: null },
      { archivedAt: { lt: since } },
    ])
  })

  it("keeps counting archived tasks as existing when there was no archive pass", async () => {
    txRoutineFind.mockResolvedValue({
      id: "r1", workspaceId: "ws1", title: "Daily", description: null, priority: "NONE",
      status: "ACTIVE", startDate: new Date(2020, 0, 1), endDate: null, repeatType: "DAILY",
      repeatInterval: 1, repeatDays: [], repeatMonthBy: null, projects: [],
    })
    txFindMany.mockResolvedValue([])
    txCreate.mockResolvedValue({ id: "t" })

    await generateRoutineTasks("r1")

    expect(windowQuery().where.OR).toBeUndefined()
  })
})
