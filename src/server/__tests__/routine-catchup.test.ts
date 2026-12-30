import { describe, expect, it, vi } from "vitest"
import { addRepeatInterval, nextOccurrence } from "@/lib/routine-rules"
import { mergeLateTasks } from "@/lib/routine-generator"

const D = (d: string) => new Date(`${d}T00:00:00Z`)
const day = (d: Date | null) => d?.toISOString().slice(0, 10)
const monthly = { repeatType: "MONTHLY", repeatInterval: 1, repeatDays: [], repeatMonthBy: "DAY_OF_MONTH", startDate: D("2026-11-01") }

describe("routine rules (RTN-02)", () => {
  it("next occurrence of a monthly routine", () => {
    expect(day(nextOccurrence(monthly, D("2026-12-01")))).toBe("2027-01-01")
    expect(day(nextOccurrence({ ...monthly, endDate: D("2026-12-15") }, D("2026-12-01")))).toBeUndefined()
  })

  it("after I finish: the interval counts from the day it was done, month ends clamp", () => {
    expect(day(addRepeatInterval(D("2026-12-04"), "MONTHLY", 1))).toBe("2027-01-04")
    expect(day(addRepeatInterval(D("2027-01-31"), "MONTHLY", 1))).toBe("2027-02-28")
    expect(day(addRepeatInterval(D("2026-12-04"), "WEEKLY", 2))).toBe("2026-12-18")
    expect(day(addRepeatInterval(D("2026-12-04"), "YEARLY", 1))).toBe("2027-12-04")
  })
})

describe("mergeLateTasks: never two open tasks of a routine", () => {
  const db = (open: object[]) => {
    const m = { findMany: vi.fn().mockResolvedValue(open), updateMany: vi.fn(), update: vi.fn() }
    return { m, tx: { task: m } as unknown as Parameters<typeof mergeLateTasks>[0] }
  }

  it("the November one (postponed to 4 Dec) absorbs December's: newest deadline, later day, 1 skipped", async () => {
    const { m, tx } = db([
      { id: "nov", dueDate: D("2026-11-01"), scheduledDate: D("2026-12-04"), skippedCount: 0 },
      { id: "dec", dueDate: D("2026-12-01"), scheduledDate: D("2026-12-01"), skippedCount: 0 },
      { id: "jan", dueDate: D("2027-01-01"), scheduledDate: D("2027-01-01"), skippedCount: 0 },
    ])
    const res = await mergeLateTasks(tx, "r1", "ws1", D("2026-12-04"))
    expect(res).toEqual([{ keptId: "nov", archivedId: "dec" }])
    expect(m.updateMany.mock.calls[0][0].where).toEqual({ id: { in: ["dec"] } })
    expect(m.update.mock.calls[0][0]).toMatchObject({ where: { id: "nov" }, data: { dueDate: D("2026-12-01"), scheduledDate: D("2026-12-04"), skippedCount: 1 } })
  })

  it("does nothing while only one occurrence has come", async () => {
    const { m, tx } = db([
      { id: "dec", dueDate: D("2026-12-01"), scheduledDate: D("2026-12-05"), skippedCount: 0 },
      { id: "jan", dueDate: D("2027-01-01"), scheduledDate: D("2027-01-01"), skippedCount: 0 },
    ])
    expect(await mergeLateTasks(tx, "r1", "ws1", D("2026-12-04"))).toEqual([])
    expect(m.update).not.toHaveBeenCalled()
  })
})
