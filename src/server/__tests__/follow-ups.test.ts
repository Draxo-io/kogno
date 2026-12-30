import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  taskCreate: vi.fn(),
  taskFindFirst: vi.fn(),
  taskUpdate: vi.fn(),
  ownedFindMany: vi.fn(),
  projectPersonFindMany: vi.fn(),
  taskPersonFindMany: vi.fn(),
  postponementCreate: vi.fn(),
  logJournalEntry: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: {
    task: { create: m.taskCreate, findFirst: m.taskFindFirst, update: m.taskUpdate, findMany: m.ownedFindMany },
    note: { findMany: m.ownedFindMany },
    person: { findMany: m.ownedFindMany },
    project: { findMany: m.ownedFindMany },
    projectPerson: { findMany: m.projectPersonFindMany },
    taskPerson: { findMany: m.taskPersonFindMany },
    taskPostponement: { create: m.postponementCreate },
  },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))

import {
  applyReview, archiveTask, buildHistory, convertToMyTask, createFollowUp, createFollowUpTask, markDelivered,
  nudge, postpone, setStar, snooze, updateTask, withCounters, workedOn, createTask,
} from "@/server/services/tasks"
import { defaultRemindDay, isStarred, lateDays, nudgeText, whatsappUrl } from "@/lib/follow-ups"

type Row = Record<string, unknown>
let rows: Map<string, Row>

const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : d)

beforeEach(() => {
  vi.clearAllMocks()
  rows = new Map()
  m.ownedFindMany.mockImplementation(async ({ where }) => (where.id?.in ?? []).map((id: string) => ({ id })))
  m.projectPersonFindMany.mockResolvedValue([])
  m.taskPersonFindMany.mockResolvedValue([])
  m.taskCreate.mockImplementation(async ({ data }) => {
    const row = { id: `t${rows.size + 1}`, status: "NOT_DONE", ...data, projects: [], people: [], postponements: [] }
    rows.set(row.id as string, row)
    return row
  })
  m.taskFindFirst.mockImplementation(async ({ where }) => {
    // Every lookup must be scoped to the workspace (the isolation boundary)…
    expect(where.workspaceId).toBe("ws1")
    const row = rows.get(where.id)
    if (!row || row.workspaceId !== where.workspaceId) return null
    // …and honour archivedAt: null like Postgres would.
    if (where.archivedAt === null && row.archivedAt) return null
    return { ...row, assignee: row.assigneePersonId ? { id: row.assigneePersonId, name: "Miguel Torres" } : null }
  })
  m.taskUpdate.mockImplementation(async ({ where, data }) => {
    const row = rows.get(where.id)!
    const next: Row = { ...row }
    for (const [k, v] of Object.entries(data)) {
      if (k === "projects" || k === "people") continue
      next[k] = v && typeof v === "object" && "increment" in (v as object) ? (row[k] as number) + (v as { increment: number }).increment : v
    }
    next.postponements = [...((row.postponements as unknown[]) ?? [])]
    rows.set(where.id, next)
    return next
  })
})

function seedFollowUp(extra: Row = {}) {
  const row = {
    id: "f1", workspaceId: "ws1", title: "Send the certificate", status: "NOT_DONE", source: "human",
    assigneePersonId: "p1", scheduledDate: new Date("2026-10-08T00:00:00Z"), dueDate: new Date("2026-10-07T00:00:00Z"),
    nudgeCount: 0, routineId: null, projects: [], people: [], postponements: [], ...extra,
  }
  rows.set("f1", row)
  return row
}

function seedTask(extra: Row = {}) {
  const row = {
    id: "m1", workspaceId: "ws1", title: "Review contract", status: "NOT_DONE", source: "human",
    assigneePersonId: null, scheduledDate: new Date("2026-10-04T00:00:00Z"), dueDate: null, routineId: null,
    projects: [], people: [], postponements: [], ...extra,
  }
  rows.set("m1", row)
  return row
}

describe("createFollowUp", () => {
  it("stores the assignee, the deadline and a reminder the day after it; no priority", async () => {
    const t = await createFollowUp("ws1", { title: "Send the certificate", assigneePersonId: "p1", dueDate: "2026-10-08", today: "2026-10-05" })
    const data = m.taskCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ assigneePersonId: "p1", priority: "NONE" })
    expect(iso(data.dueDate)).toBe("2026-10-08")
    expect(iso(data.scheduledDate)).toBe("2026-10-09")
    expect(t.id).toBe("t1")
    expect(m.logJournalEntry.mock.calls[0][4]).toMatchObject({ kind: "follow-up", assigneePersonId: "p1" })
  })

  it("without a deadline reminds me in 14 days, and never lists the assignee as involved", async () => {
    m.projectPersonFindMany.mockResolvedValueOnce([{ personId: "p1" }, { personId: "p2" }])
    await createFollowUp("ws1", { title: "X", assigneePersonId: "p1", projectIds: ["pr1"], personIds: undefined, today: "2026-10-05" })
    const data = m.taskCreate.mock.calls[0][0].data
    expect(iso(data.scheduledDate)).toBe("2026-10-19")
    expect(data.people).toBeUndefined() // personIds defaults to [] for follow-ups
  })

  it("refuses a follow-up without a person", async () => {
    await expect(createFollowUp("ws1", { title: "X", assigneePersonId: "" })).rejects.toThrow(/person/)
  })
})

describe("follow-up states", () => {
  it("delivered = status DONE, journaled as a delivered follow-up", async () => {
    seedFollowUp()
    const t = await markDelivered("ws1", "f1")
    expect(t.status).toBe("DONE")
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "COMPLETED", "TASK", "f1", expect.objectContaining({ delivered: true, kind: "follow-up" }))
  })

  it("snooze moves the reminder and records a SNOOZED row (not a postponement)", async () => {
    seedFollowUp()
    const t = await snooze("ws1", "f1", "2026-10-12", "asked for more time")
    expect(iso(t.scheduledDate)).toBe("2026-10-12")
    expect(m.postponementCreate.mock.calls[0][0].data).toMatchObject({ kind: "SNOOZED", note: "asked for more time" })
    expect(withCounters(t)).toMatchObject({ workedCount: 0, postponedCount: 0 })
  })

  it("dragging a follow-up to another day is a snooze too", async () => {
    seedFollowUp()
    await updateTask("ws1", "f1", { scheduledDate: "2026-10-10" })
    expect(m.postponementCreate.mock.calls[0][0].data.kind).toBe("SNOOZED")
  })

  it("snooze and delivered refuse my own tasks", async () => {
    seedTask()
    await expect(snooze("ws1", "m1", "2026-10-10")).rejects.toThrow(/follow-up/i)
    await expect(markDelivered("ws1", "m1")).rejects.toThrow(/follow-up/i)
  })

  it("nudge counts the chase and reminds me again in 3 days", async () => {
    seedFollowUp()
    const t = await nudge("ws1", "f1", "whatsapp", "2026-10-05")
    expect(t.nudgeCount).toBe(1)
    expect(iso(t.scheduledDate)).toBe("2026-10-08")
    expect(m.postponementCreate.mock.calls[0][0].data).toMatchObject({ kind: "SNOOZED", note: "Nudged via whatsapp" })
  })

  it("+ Create follow-up makes my own task for today, linked and titled after the person", async () => {
    seedFollowUp()
    const t = await createFollowUpTask("ws1", "f1", "2026-10-05")
    const data = m.taskCreate.mock.calls[0][0].data
    expect(data).toMatchObject({ title: "Follow up Miguel Torres: Send the certificate", followUpOfId: "f1", assigneePersonId: null })
    expect(iso(data.scheduledDate)).toBe("2026-10-05")
    expect(data.people).toEqual({ create: [{ personId: "p1" }] })
    expect(t.followUpOfId).toBe("f1")
  })

  it("convert to my task clears the assignee and keeps the person linked", async () => {
    seedFollowUp()
    const t = await convertToMyTask("ws1", "f1")
    expect(t.assigneePersonId).toBeNull()
    const data = m.taskUpdate.mock.calls[0][0].data
    expect(data.people).toEqual({ deleteMany: {}, create: [{ personId: "p1" }] })
    expect(m.logJournalEntry.mock.calls[0][4]).toMatchObject({ action: "converted_to_task" })
  })
})

describe("worked on vs postponed (TSK-10)", () => {
  it("worked on records a WORKED row with the note, even on the same day", async () => {
    seedTask({ scheduledDate: new Date("2026-10-05T00:00:00Z") })
    const t = await workedOn("ws1", "m1", "2026-10-05", "drafted section 2")
    expect(m.postponementCreate.mock.calls[0][0].data).toMatchObject({ kind: "WORKED", note: "drafted section 2" })
    expect(m.logJournalEntry.mock.calls[0][4]).toMatchObject({ action: "worked_on", nextDate: "2026-10-05", note: "drafted section 2" })
    expect(withCounters(t)).toMatchObject({ workedCount: 1, postponedCount: 0 })
  })

  it("postpone records POSTPONED; a plain drag forward too", async () => {
    seedTask()
    await postpone("ws1", "m1", "2026-10-06")
    await updateTask("ws1", "m1", { scheduledDate: "2026-10-09" })
    expect(m.postponementCreate.mock.calls.map((c) => c[0].data.kind)).toEqual(["POSTPONED", "POSTPONED"])
  })

  it("a backward drag is not a postponement", async () => {
    seedTask({ scheduledDate: new Date("2026-10-09T00:00:00Z") })
    await updateTask("ws1", "m1", { scheduledDate: "2026-10-06" })
    expect(m.postponementCreate).not.toHaveBeenCalled()
  })

  it("worked on refuses a follow-up", async () => {
    seedFollowUp()
    await expect(workedOn("ws1", "f1", "2026-10-06")).rejects.toThrow(/snooze/)
  })

  it("withCounters counts WORKED and POSTPONED, not SNOOZED", () => {
    const t = withCounters({ id: "x", postponements: [{ kind: "WORKED" }, { kind: "POSTPONED" }, { kind: "POSTPONED" }, { kind: "SNOOZED" }] })
    expect(t).toEqual({ id: "x", workedCount: 1, postponedCount: 2, replannedCount: 0 })
  })
})

describe("updateTask regressions", () => {
  it("looks tasks up by workspace and only active ones: an archived task is not found", async () => {
    seedTask({ archivedAt: new Date("2026-10-01T00:00:00Z") })
    await expect(updateTask("ws1", "m1", { title: "X" })).rejects.toThrow(/not found/i)
    await expect(workedOn("ws1", "m1", "2026-10-06")).rejects.toThrow(/not found/i)
    for (const call of m.taskFindFirst.mock.calls) expect(call[0].where).toMatchObject({ workspaceId: "ws1", archivedAt: null })
    expect(m.taskUpdate).not.toHaveBeenCalled()
  })

  it("re-sending DONE for a done task keeps completedAt and does not journal a completion", async () => {
    const completedAt = new Date("2026-10-01T09:00:00Z")
    seedTask({ status: "DONE", completedAt })
    await updateTask("ws1", "m1", { status: "DONE", title: "Review contract v2" })
    const data = m.taskUpdate.mock.calls[0][0].data
    expect(data).not.toHaveProperty("completedAt")
    expect(data).not.toHaveProperty("status")
    expect(data.title).toBe("Review contract v2")
    expect(rows.get("m1")!.completedAt).toBe(completedAt)
    expect(m.logJournalEntry.mock.calls.map((c) => c[1])).not.toContain("COMPLETED")
  })

  it("routine de-dup archives the stale copy but still saves the other fields of the PATCH", async () => {
    seedTask({ routineId: "r1" })
    m.taskFindFirst.mockImplementationOnce(async ({ where }) => ({ ...rows.get(where.id) })) // the task itself
    m.taskFindFirst.mockImplementationOnce(async () => ({ id: "m9" })) // the routine's task already on that day
    const out = await updateTask("ws1", "m1", { scheduledDate: "2026-10-06", title: "Renamed", priority: "HIGH" })
    expect(out.deduplicated).toBe(true)
    const data = m.taskUpdate.mock.calls[0][0].data
    expect(data).toMatchObject({ title: "Renamed", priority: "HIGH", archivedAt: expect.any(Date) })
    expect(data).not.toHaveProperty("scheduledDate")
    expect(m.postponementCreate).not.toHaveBeenCalled()
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "ARCHIVED", "TASK", "m1", expect.objectContaining({ reason: "routine-dedup", title: "Renamed" }))
  })

  it("archiving an archived task changes nothing and journals nothing", async () => {
    seedTask({ archivedAt: new Date("2026-10-01T00:00:00Z") })
    await archiveTask("ws1", "m1", { reason: "cancelled" })
    expect(m.taskUpdate).not.toHaveBeenCalled()
    expect(m.logJournalEntry).not.toHaveBeenCalled()
  })
})

describe("review overdue (TSK-11)", () => {
  it("applies each decision with its kind and keeps going after a failure", async () => {
    seedTask()
    seedFollowUp()
    rows.set("m2", { id: "m2", workspaceId: "ws1", title: "Pay tax", status: "NOT_DONE", assigneePersonId: null, scheduledDate: new Date("2026-10-03T00:00:00Z"), routineId: null, projects: [], people: [], postponements: [] })
    const out = await applyReview("ws1", [
      { id: "m1", action: "worked" },
      { id: "m2", action: "postpone", date: "2026-10-06" },
      { id: "f1", action: "snooze" },
      { id: "missing", action: "done" },
    ], "2026-10-05")
    expect(out.applied).toBe(3)
    expect(out.results[3]).toMatchObject({ id: "missing", ok: false })
    expect(m.postponementCreate.mock.calls.map((c) => [c[0].data.kind, iso(c[0].data.toDate)])).toEqual([
      ["WORKED", "2026-10-05"],
      ["POSTPONED", "2026-10-06"],
      ["SNOOZED", "2026-10-05"],
    ])
  })

  it("done marks my task done; delivered closes a follow-up; done refuses a follow-up", async () => {
    seedTask()
    seedFollowUp()
    const out = await applyReview("ws1", [{ id: "m1", action: "done" }, { id: "f1", action: "done" }, { id: "f1", action: "delivered" }], "2026-10-05")
    expect(out.results.map((r) => r.ok)).toEqual([true, false, true])
    expect(rows.get("m1")!.status).toBe("DONE")
    expect(rows.get("f1")!.status).toBe("DONE")
  })

  it("follow_up_task creates my task today and moves the follow-up to tomorrow", async () => {
    seedFollowUp()
    await applyReview("ws1", [{ id: "f1", action: "follow_up_task" }], "2026-10-05")
    expect(m.taskCreate.mock.calls[0][0].data.followUpOfId).toBe("f1")
    expect(iso(rows.get("f1")!.scheduledDate)).toBe("2026-10-06")
  })

  it("cancel archives the task as cancelled (my task or a follow-up)", async () => {
    seedTask()
    seedFollowUp()
    const out = await applyReview("ws1", [{ id: "m1", action: "cancel" }, { id: "f1", action: "cancel" }], "2026-10-05")
    expect(out.results.map((r) => r.ok)).toEqual([true, true])
    expect(rows.get("m1")!.archivedAt).toBeInstanceOf(Date)
    expect(rows.get("f1")!.archivedAt).toBeInstanceOf(Date)
    expect(m.logJournalEntry.mock.calls.filter((c) => c[0] === "ws1" && c[1] === "ARCHIVED").map((c) => c[4])).toEqual([
      expect.objectContaining({ reason: "cancelled" }), expect.objectContaining({ reason: "cancelled" }),
    ])
  })

  it("rejects an unknown action", async () => {
    seedTask()
    const out = await applyReview("ws1", [{ id: "m1", action: "archive" as never }])
    expect(out.results[0]).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid action/) })
  })
})

describe("the day star (TSK-12)", () => {
  it("stars for a given day and unstars", async () => {
    seedTask()
    const t = await setStar("ws1", "m1", "2026-10-05")
    expect(iso(t.starredOn)).toBe("2026-10-05")
    expect(m.logJournalEntry.mock.calls[0][4]).toMatchObject({ action: "starred", day: "2026-10-05" })
    const u = await setStar("ws1", "m1", null)
    expect(u.starredOn).toBeNull()
  })

  it("a follow-up cannot be starred", async () => {
    seedFollowUp()
    await expect(setStar("ws1", "f1", "2026-10-05")).rejects.toThrow(/star/)
  })

  it("a new task scheduled today can be created already starred", async () => {
    const t = await createTask("ws1", { title: "Testar app iOS", scheduledDate: "2026-10-15", starred: true, today: "2026-10-15" })
    expect(iso(t.starredOn)).toBe("2026-10-15")
    expect(m.logJournalEntry.mock.calls[0][4]).toMatchObject({ starred: "2026-10-15" })
  })

  it("the star on creation does not depend on the day (TDY-02)", async () => {
    const later = await createTask("ws1", { title: "Later", scheduledDate: "2026-10-16", starred: true, today: "2026-10-15" })
    expect(iso(later.starredOn)).toBe("2026-10-15")
    const undated = await createTask("ws1", { title: "Undated", starred: true, today: "2026-10-15" })
    expect(iso(undated.starredOn)).toBe("2026-10-15")
  })

  it("lasts until it is removed (TDY-02)", () => {
    expect(isStarred({ starredOn: "2026-10-05T00:00:00.000Z" })).toBe(true)
    expect(isStarred({ starredOn: null })).toBe(false)
  })
})

describe("follow-up helpers", () => {
  it("default reminder: day after the deadline, never in the past; 14 days without one", () => {
    expect(defaultRemindDay("2026-10-08", "2026-10-05")).toBe("2026-10-09")
    expect(defaultRemindDay("2026-09-01", "2026-10-05")).toBe("2026-10-05")
    expect(defaultRemindDay(null, "2026-10-05")).toBe("2026-10-19")
  })

  it("late days and the WhatsApp link with the prefilled text", () => {
    expect(lateDays({ dueDate: "2026-10-03T00:00:00.000Z" }, "2026-10-05")).toBe(2)
    expect(lateDays({ dueDate: "2026-10-09T00:00:00.000Z" }, "2026-10-05")).toBe(0)
    const text = nudgeText("Miguel Torres", "Send the certificate", "2026-10-08")
    expect(text).toBe('Hi Miguel, just checking in on "Send the certificate" (we said 8 Oct). Any news?')
    expect(whatsappUrl("+55 (11) 98765-4321", "hi")).toBe("https://wa.me/5511987654321?text=hi")
    expect(whatsappUrl("123", "hi")).toBeNull()
  })

  it("history lists agreed, deadline passed, snoozes and follow-up tasks in order", () => {
    const events = buildHistory({
      createdAt: new Date("2026-09-09T10:00:00Z"),
      dueDate: new Date("2026-10-08T00:00:00Z"),
      completedAt: null,
      status: "NOT_DONE",
      agreedInNote: { title: "Meeting 9 Sep", date: new Date("2026-09-09T00:00:00Z") },
      postponements: [{ kind: "SNOOZED", toDate: new Date("2026-10-10T00:00:00Z"), note: null, postponedAt: new Date("2026-10-09T08:00:00Z") }],
      followUpTasks: [{ title: "Call Miguel", createdAt: new Date("2026-10-10T09:00:00Z") }],
    }, "2026-10-10")
    expect(events.map((e) => e.label)).toEqual([
      'Agreed in "Meeting 9 Sep"',
      "Deadline passed",
      "Snoozed until 10 Oct",
      'Follow-up task created: "Call Miguel"',
    ])
  })
})
