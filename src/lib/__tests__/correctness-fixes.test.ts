import { describe, expect, it, vi } from "vitest"
import { persistSnapshot } from "@/lib/note-autosave"
import { boardDay, daysBetween, isOverdue } from "@/lib/follow-ups"
import { formatDayMonth } from "@/lib/dates"
import { dayInTimeZone } from "@/server/services/dates"

describe("note autosave: a confirmed save only clears what it saved (fix 1)", () => {
  it("keeps a keystroke typed while the request was in flight", async () => {
    const pending = { current: "hello" as string | null }
    const onConfirmed = vi.fn()
    let resolve!: (ok: boolean) => void
    const save = vi.fn(() => new Promise<boolean>((r) => { resolve = r }))

    const run = persistSnapshot(pending, "hello", save, onConfirmed)
    pending.current = "hello world" // typed during the request
    resolve(true)
    await run

    expect(pending.current).toBe("hello world")
    expect(onConfirmed).not.toHaveBeenCalled()
  })

  it("clears the pending body and the local draft when the latest text was saved", async () => {
    const pending = { current: "done" as string | null }
    const onConfirmed = vi.fn()
    await persistSnapshot(pending, "done", async () => true, onConfirmed)
    expect(pending.current).toBeNull()
    expect(onConfirmed).toHaveBeenCalledTimes(1)
  })

  it("a failed save keeps everything", async () => {
    const pending = { current: "x" as string | null }
    const onConfirmed = vi.fn()
    expect(await persistSnapshot(pending, "x", async () => false, onConfirmed)).toBe(false)
    expect(pending.current).toBe("x")
    expect(onConfirmed).not.toHaveBeenCalled()
  })
})

describe("one overdue rule, by date mode (fix 2)", () => {
  const today = "2026-10-05"
  const task = { status: "NOT_DONE", scheduledDate: "2026-10-07T00:00:00.000Z", dueDate: "2026-10-03T00:00:00.000Z" }

  it("Scheduled for: the scheduled day decides (deadline only as a fallback)", () => {
    expect(boardDay(task, "scheduledDate")).toBe("2026-10-07")
    expect(isOverdue(task, today, "scheduledDate")).toBe(false)
    expect(isOverdue({ status: "NOT_DONE", scheduledDate: null, dueDate: "2026-10-03T00:00:00.000Z" }, today)).toBe(true)
  })

  it("Due date: the deadline decides (scheduled day only as a fallback)", () => {
    expect(boardDay(task, "dueDate")).toBe("2026-10-03")
    expect(isOverdue(task, today, "dueDate")).toBe(true)
  })

  it("done tasks and tasks without a date are never overdue; today is not overdue", () => {
    expect(isOverdue({ ...task, status: "DONE" }, today, "dueDate")).toBe(false)
    expect(isOverdue({ status: "NOT_DONE", scheduledDate: null, dueDate: null }, today)).toBe(false)
    expect(isOverdue({ status: "NOT_DONE", scheduledDate: "2026-10-05T00:00:00.000Z" }, today)).toBe(false)
  })

  it("daysBetween has a single implementation (calendar days)", () => {
    expect(daysBetween("2026-10-03", "2026-10-05")).toBe(2)
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2) // across the DST change
  })
})

describe("time zones (fix 11)", () => {
  it("formatDayMonth shows the stored calendar day, whatever the browser's zone", () => {
    expect(formatDayMonth("2026-10-05T00:00:00.000Z")).toBe("05/10")
    expect(formatDayMonth("2026-01-01")).toBe("01/01")
  })

  it("dayInTimeZone: the user's day, not the UTC one", () => {
    const lateEvening = new Date("2026-10-04T23:30:00Z")
    expect(dayInTimeZone("Europe/Lisbon", lateEvening)).toBe("2026-10-05")
    expect(dayInTimeZone("America/Sao_Paulo", lateEvening)).toBe("2026-10-04")
    expect(dayInTimeZone("Not/AZone", lateEvening)).toBe("2026-10-05") // falls back to Lisbon
  })
})
