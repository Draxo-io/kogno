import { describe, expect, it } from "vitest"
import { isNoopPlan, revertPlan, taskSnapshot, type TaskSnapshot } from "@/lib/task-snapshot"
import type { TaskWithRelations } from "@/types/task"

const today = "2026-10-09"
const iso = (day: string) => `${day}T00:00:00.000Z`

function makeTask(extra: Partial<TaskWithRelations> = {}): TaskWithRelations {
  return {
    id: "t1", title: "Review the contract", description: "Read clause 4", status: "NOT_DONE", progress: 0, priority: "MEDIUM",
    dueDate: iso("2026-10-15"), scheduledDate: iso(today), completedAt: null, routineId: null, noteId: null, archivedAt: null,
    createdAt: iso(today), updatedAt: iso(today),
    projects: [{ projectId: "pr1", project: { id: "pr1", name: "Registo" } }],
    people: [{ personId: "p9", person: { id: "p9", name: "Bruno Reis", threeLetterCode: "AUG", avatarUrl: null } }],
    routine: null, workedCount: 0, postponedCount: 0, ...extra,
  }
}

const snap = (extra: Partial<TaskSnapshot> = {}) => ({ ...taskSnapshot(makeTask()), ...extra })

describe("taskSnapshot (TSK-16)", () => {
  it("captures every editable field as the dialog sees it", () => {
    expect(taskSnapshot(makeTask({ starredOn: iso(today) }))).toEqual({
      title: "Review the contract",
      description: "Read clause 4",
      priority: "MEDIUM",
      scheduledDate: today,
      dueDate: "2026-10-15",
      projectIds: ["pr1"],
      personIds: ["p9"],
      assigneePersonId: null,
      starred: true,
    })
  })

  it("empty dates and a missing description become empty strings, and a star from an earlier day still counts", () => {
    const s = taskSnapshot(makeTask({ description: null, dueDate: null, scheduledDate: null, starredOn: iso("2026-10-08") }))
    expect(s).toMatchObject({ description: "", dueDate: "", scheduledDate: "", starred: true })
  })

  it("overrides let the dialog compare against what is typed, not what was saved", () => {
    expect(taskSnapshot(makeTask(), { title: "Typed title" }).title).toBe("Typed title")
  })
})

describe("revertPlan (TSK-16)", () => {
  it("an untouched dialog has nothing to revert", () => {
    const plan = revertPlan(snap(), snap())
    expect(plan).toEqual({ patch: null, starAction: null })
    expect(isNoopPlan(plan)).toBe(true)
  })

  it("only the changed fields come back, with their old values", () => {
    const plan = revertPlan(snap(), snap({ title: "Other title", priority: "HIGH" }))
    expect(plan.patch).toEqual({ title: "Review the contract", priority: "MEDIUM" })
    expect(isNoopPlan(plan)).toBe(false)
  })

  it("cleared text and dates revert as null, so the PATCH really empties them", () => {
    const plan = revertPlan(snap({ description: "", dueDate: "", scheduledDate: "" }), snap({ description: "New", dueDate: "2026-11-01", scheduledDate: "2026-11-02" }))
    expect(plan.patch).toEqual({ description: null, dueDate: null, scheduledDate: null })
  })

  it("relation lists compare by content, not by order", () => {
    expect(revertPlan(snap({ projectIds: ["a", "b"] }), snap({ projectIds: ["b", "a"] })).patch).toBeNull()
    expect(revertPlan(snap({ personIds: ["a", "b"] }), snap({ personIds: ["a"] })).patch).toEqual({ personIds: ["a", "b"] })
  })

  it("the assignee reverts too (a task turned into a follow-up goes back to mine)", () => {
    expect(revertPlan(snap({ assigneePersonId: null }), snap({ assigneePersonId: "p2" })).patch).toEqual({ assigneePersonId: null })
  })

  it("the star is an action, never part of the PATCH", () => {
    expect(revertPlan(snap({ starred: true }), snap({ starred: false }))).toEqual({ patch: null, starAction: "star" })
    expect(revertPlan(snap({ starred: false }), snap({ starred: true }))).toEqual({ patch: null, starAction: "unstar" })
  })
})
