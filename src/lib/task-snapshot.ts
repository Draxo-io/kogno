import { dayOf, isStarred } from "@/lib/follow-ups"
import type { TaskWithRelations } from "@/types/task"

/**
 * TSK-16 — Cancel = revert (saving path 1).
 *
 * The task / follow-up dialogs keep autosaving, so by the time the user hits
 * Cancel the edits are already on the server. The dialog therefore snapshots
 * the editable fields when it opens, and Cancel sends the difference back in
 * one PATCH. Everything here is pure: no fetch, no React.
 *
 * The star is not a PATCH field (it is the `star` / `unstar` action), so the
 * plan carries it separately.
 */

export interface TaskSnapshot {
  title: string
  description: string
  priority: TaskWithRelations["priority"]
  /** Calendar day ("" = none). */
  scheduledDate: string
  /** Calendar day ("" = none). */
  dueDate: string
  projectIds: string[]
  personIds: string[]
  assigneePersonId: string | null
  starred: boolean
}

export interface RevertPlan {
  /** Fields to PATCH back, or null when none changed. */
  patch: Record<string, unknown> | null
  /** The action that puts the star back, or null when it did not change. */
  starAction: "star" | "unstar" | null
}

const sorted = (ids: string[]) => [...ids].sort()
const sameIds = (a: string[], b: string[]) => {
  if (a.length !== b.length) return false
  const [x, y] = [sorted(a), sorted(b)]
  return x.every((id, i) => id === y[i])
}

/** The editable state of a task as the dialog sees it when it opens. */
export function taskSnapshot(task: TaskWithRelations, overrides: Partial<TaskSnapshot> = {}): TaskSnapshot {
  return {
    title: task.title,
    description: task.description ?? "",
    priority: task.priority,
    scheduledDate: dayOf(task.scheduledDate) ?? "",
    dueDate: dayOf(task.dueDate) ?? "",
    projectIds: task.projects.map((p) => p.projectId),
    personIds: task.people.map((p) => p.personId),
    assigneePersonId: task.assigneePersonId ?? null,
    starred: isStarred(task),
    ...overrides,
  }
}

/**
 * What Cancel has to send so the task looks like `before` again. Only the
 * fields that actually differ are included, so an untouched dialog produces
 * `{ patch: null, starAction: null }` — and Cancel closes without a request.
 */
export function revertPlan(before: TaskSnapshot, after: TaskSnapshot): RevertPlan {
  const patch: Record<string, unknown> = {}
  if (before.title !== after.title) patch.title = before.title
  if (before.description !== after.description) patch.description = before.description || null
  if (before.priority !== after.priority) patch.priority = before.priority
  if (before.scheduledDate !== after.scheduledDate) patch.scheduledDate = before.scheduledDate || null
  if (before.dueDate !== after.dueDate) patch.dueDate = before.dueDate || null
  if (!sameIds(before.projectIds, after.projectIds)) patch.projectIds = sorted(before.projectIds)
  if (!sameIds(before.personIds, after.personIds)) patch.personIds = sorted(before.personIds)
  if (before.assigneePersonId !== after.assigneePersonId) patch.assigneePersonId = before.assigneePersonId
  return {
    patch: Object.keys(patch).length ? patch : null,
    starAction: before.starred === after.starred ? null : before.starred ? "star" : "unstar",
  }
}

/** True when Cancel has nothing to undo (and must not call the API). */
export function isNoopPlan(plan: RevertPlan): boolean {
  return plan.patch === null && plan.starAction === null
}
