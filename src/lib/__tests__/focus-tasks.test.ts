import { describe, expect, it } from "vitest"
import { focusRows, lastSafeDay, nextFocusDay, type FocusTaskInput } from "@/lib/focus-tasks"

// Monday 28 December 2026.
const MON = "2026-12-28"
const SUN = "2027-01-03"
const proj = (projectId: string, parentId: string | null = null) => ({ projectId, project: { name: projectId, parentId } })
const t = (id: string, o: Partial<FocusTaskInput> = {}): FocusTaskInput => ({
  id, title: id, status: "NOT_DONE", dueDate: null, scheduledDate: MON, starredOn: null, routineId: null, rank: 50, createdAt: "2026-12-01", projects: [proj("p1")], ...o,
})
const block = (id: string, projectId: string, kind = "FOCUS") => ({ id, projectId, kind })
const rows = (tasks: FocusTaskInput[], blocks = [block("b1", "p1")], later: { projectId: string; day: string }[] = []) => focusRows(tasks, blocks, later, MON, SUN)

describe("focus rows (TDY-02)", () => {
  it("urgent: starred, due today, due before the next focus; a task only planned for today can wait", () => {
    const r = rows([
      t("plain", { rank: 40 }), t("high", { rank: 80 }), t("today", { dueDate: MON }), t("wed", { scheduledDate: "2026-12-30", dueDate: "2026-12-30" }),
      t("star", { starredOn: "2026-12-20" }), t("far", { dueDate: "2027-01-20" }), t("later", { scheduledDate: "2026-12-29" }),
    ]).b1
    expect(r.tasks.map((x) => [x.id, x.urgent, x.deadline])).toEqual([
      ["star", true, null], ["today", true, "today"], ["wed", true, "last"], ["high", false, null], ["far", false, null], ["plain", false, null],
    ])
  })

  it("a routine's due date is not a deadline: only the star makes it urgent", () => {
    const r = rows([t("r", { routineId: "x", dueDate: MON }), t("important", { routineId: "y", dueDate: MON, starredOn: MON })]).b1
    expect(r.tasks.map((x) => [x.id, x.urgent])).toEqual([["important", true], ["r", false]])
  })

  it("a deadline with a focus of the project (or its parent) before it can wait", () => {
    const wed = t("wed", { dueDate: "2026-12-30", projects: [proj("sub", "p1")] })
    expect(rows([wed], undefined, [{ projectId: "p1", day: "2026-12-29" }]).b1.tasks[0]).toMatchObject({ deadline: null, project: "sub" })
    expect(rows([wed], undefined, [{ projectId: "p1", day: "2026-12-31" }]).b1.tasks[0].deadline).toBe("last")
    expect(rows([wed], undefined, [{ projectId: "other", day: "2026-12-29" }]).b1.tasks[0].deadline).toBe("last")
  })

  it("overdue stays out of the row, only counted; urgent when starred or with a deadline", () => {
    expect(rows([t("a", { scheduledDate: "2026-12-20" })]).b1).toEqual({ tasks: [], overdue: { count: 1, urgent: false } })
    expect(rows([t("a", { scheduledDate: "2026-12-20", dueDate: MON }), t("r", { routineId: "x", scheduledDate: "2026-12-20", dueDate: "2026-12-20" })]).b1.overdue).toEqual({ count: 2, urgent: true })
  })

  it("one row per task: the sub-project's own focus before the parent's; a review holds none", () => {
    const sub = t("s", { projects: [proj("sub", "p1")] })
    const r = rows([sub, t("a")], [block("rev", "p1", "REVIEW"), block("b1", "p1"), block("b2", "sub")])
    expect(r.b1.tasks.map((x) => x.id)).toEqual(["a"])
    expect(r.b2.tasks.map((x) => x.id)).toEqual(["s"])
    expect(r.rev.tasks).toEqual([])
  })

  it("no focus planned ahead: to the end of the week, and a Friday covers Monday", () => {
    expect(lastSafeDay(null, MON, SUN)).toBe(SUN)
    expect(lastSafeDay(null, "2027-01-01", SUN)).toBe("2027-01-04")
    expect(lastSafeDay("2026-12-30", MON, SUN)).toBe("2026-12-29")
  })

  it("Not today: the next planned weekday, else next Monday", () => {
    expect(nextFocusDay(MON, ["2026-12-30"])).toBe("2026-12-30")
    expect(nextFocusDay("2026-12-30", [])).toBe("2027-01-04")
    expect(nextFocusDay("2026-12-30", ["2027-01-02"])).toBe("2027-01-04") // a Saturday doesn't count
    expect(nextFocusDay(MON, [])).toBe("2027-01-04")
    expect(nextFocusDay("2027-01-03", [])).toBe("2027-01-04")
  })
})
