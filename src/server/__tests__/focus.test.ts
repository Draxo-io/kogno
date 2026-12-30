import { describe, expect, it } from "vitest"
import { liveSeconds, parseFocusSettings, parseWeekdays, periodRange, askedPerWeek } from "@/server/services/focus"
import { focusQueue } from "@/components/focus/project-focus"
import type { TaskWithRelations } from "@/types/task"

describe("focus (FOC-03)", () => {
  it("periods: weeks Monday–Sunday, months, bimesters, quarters, semesters, years", () => {
    expect(periodRange("2026-12-05", "DAY")).toEqual(["2026-12-05", "2026-12-05"])
    expect(periodRange("2026-12-04", "WEEK")).toEqual(["2026-11-30", "2026-12-06"])
    expect(periodRange("2027-02-10", "MONTH")).toEqual(["2027-02-01", "2027-02-28"])
    expect(periodRange("2026-12-05", "BIMESTER")).toEqual(["2026-11-01", "2026-12-31"])
    expect(periodRange("2026-08-15", "QUARTER")).toEqual(["2026-07-01", "2026-09-30"])
    expect(periodRange("2026-05-15", "SEMESTER")).toEqual(["2026-01-01", "2026-06-30"])
    expect(periodRange("2026-05-15", "YEAR")).toEqual(["2026-01-01", "2026-12-31"])
  })

  it("a goal's pace in minutes a week (FOC-04)", () => {
    expect(askedPerWeek(60, "WEEK")).toBe(60)
    expect(askedPerWeek(30, "DAY")).toBe(150) // weekdays only
    expect(askedPerWeek(120, "MONTH")).toBe(28)
    expect(askedPerWeek(null, null)).toBeNull()
  })

  it("project settings: target default per week, clears with null, review never daily", () => {
    expect(parseFocusSettings({ focusMinutes: 120 })).toEqual({ focusMinutes: 120, focusUnit: "WEEK" })
    expect(parseFocusSettings({ focusMinutes: null, reviewEvery: "DAY" })).toEqual({ focusMinutes: null, reviewEvery: null })
  })

  it("live seconds count the run in progress", () => {
    const since = new Date("2026-12-04T10:00:00Z")
    expect(liveSeconds({ workedSeconds: 600, runningSince: since }, new Date("2026-12-04T10:05:00Z"))).toBe(900)
    expect(liveSeconds({ workedSeconds: 600, runningSince: null })).toBe(600)
  })

  it("weekdays from names or numbers", () => {
    expect(parseWeekdays(["fri", "Mon", 3, 9, "x"])).toEqual([1, 3, 5])
    expect(parseWeekdays("mon")).toEqual([])
  })

  it("queue (TSK-22): tracks, overdue, today, then the hidden order; one line per routine", () => {
    const t = (id: string, o: Partial<TaskWithRelations>) => ({ id, title: id, status: "NOT_DONE", priority: "NONE", rank: 50, scheduledDate: null, createdAt: "2026-11-01", projects: [], ...o }) as TaskWithRelations
    const q = focusQueue([
      t("low", { rank: 40 }),
      t("far", { scheduledDate: "2029-03-20", rank: 40, createdAt: "2026-09-30" }),
      t("high", { rank: 80 }),
      t("new", { rank: 50, createdAt: "2026-12-14" }),
      t("late", { scheduledDate: "2026-12-10" }),
      t("r-today", { routineId: "r1", scheduledDate: "2026-12-14" }),
      t("r-tomorrow", { routineId: "r1", scheduledDate: "2026-12-15" }),
      t("r-old", { routineId: "r1", scheduledDate: "2026-12-11" }),
      t("done", { status: "DONE" }),
      t("theirs", { assigneePersonId: "p1" }),
      t("step2", { trackId: "tr1", trackOrder: 2, track: { id: "tr1", name: "IA para PM", shortName: null, status: "ACTIVE" } }),
      t("step", { trackId: "tr1", trackOrder: 1, track: { id: "tr1", name: "IA para PM", shortName: null, status: "ACTIVE" } }),
      t("paused", { trackId: "tr2", trackOrder: 1, track: { id: "tr2", name: "PM", shortName: null, status: "PAUSED" } }),
    ], "2026-12-14", { low: 90 })
    expect(q.tracks.map((x) => x.id)).toEqual(["step"]) // next step only; a paused track hides
    expect(q.overdue.map((x) => x.id)).toEqual(["late"])
    expect(q.today.map((x) => x.id)).toEqual(["r-today"])
    expect(q.hiddenRoutine).toBe(2)
    // a far date doesn't change the order; the override (a move) does
    expect(q.upNext.map((x) => x.id)).toEqual(["low", "high", "new", "far"])
  })
})
