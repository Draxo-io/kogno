/**
 * TDY-02: which tasks a focus row on Today shows, and which of them can't
 * wait. Pure.
 *
 * A row answers "can I leave this focus for another day?", so it shows only
 * the tasks with a real deadline (today, or before the project's next focus)
 * and the starred ones; the others planned for today stay folded. A routine's
 * due date is only the day it repeats on, not a deadline: a routine can't
 * wait when it is marked important (its tasks are born starred).
 */

import { addDaysTo, boardDay, dayOf, isOverdue, isStarred } from "./follow-ups"
import { NEW_TASK_RANK } from "./task-rank"

export interface FocusTaskInput {
  id: string
  title: string
  status?: string
  dueDate: string | Date | null
  scheduledDate: string | Date | null
  starredOn: string | Date | null
  routineId: string | null
  rank?: number
  createdAt: string | Date
  track?: { status?: string } | null
  projects: { projectId: string; project: { name: string; parentId: string | null } }[]
}

export interface FocusTask {
  id: string
  title: string
  /** The sub-project, when the row is its parent's. */
  project: string | null
  routine: boolean
  starred: boolean
  due: string | null
  /** "today": due today or already past; "last": due before the project's next focus. */
  deadline: "today" | "last" | null
  /** Can't wait: a deadline or a star. */
  urgent: boolean
}

export interface FocusRowTasks { tasks: FocusTask[]; overdue: { count: number; urgent: boolean } }

type Block = { id: string; projectId: string; kind: string }

const projectsOf = (t: FocusTaskInput) => t.projects.flatMap((p) => [p.projectId, ...(p.project.parentId ? [p.project.parentId] : [])])

/**
 * The last day that is still "before the next focus". With none planned ahead:
 * the end of this week, and at least three days (a Friday covers Monday).
 */
export function lastSafeDay(nextFocus: string | null, day: string, weekEnd: string): string {
  if (nextFocus) return addDaysTo(nextFocus, -1)
  const three = addDaysTo(day, 3)
  return three > weekEnd ? three : weekEnd
}

/** Each task goes to one row only: its own project's focus, else the parent's. */
export function focusRows(tasks: FocusTaskInput[], blocks: Block[], later: { projectId: string; day: string }[], day: string, weekEnd: string): Record<string, FocusRowTasks> {
  const focus = blocks.filter((b) => b.kind === "FOCUS")
  const found = new Map<string, { item: FocusTask; rank: number; createdAt: string }[]>()
  const out: Record<string, FocusRowTasks> = Object.fromEntries(blocks.map((b) => [b.id, { tasks: [], overdue: { count: 0, urgent: false } }]))
  for (const t of tasks) {
    const own = t.projects.map((p) => p.projectId)
    const all = projectsOf(t)
    const block = focus.find((b) => own.includes(b.projectId)) ?? focus.find((b) => all.includes(b.projectId))
    if (!block) continue
    const next = later.filter((l) => all.includes(l.projectId) && l.day > day).map((l) => l.day).sort()[0] ?? null
    const due = dayOf(t.dueDate)
    const planned = boardDay(t)
    const starred = isStarred(t)
    const deadline = t.routineId || !due ? null : due <= day ? "today" : due <= lastSafeDay(next, day, weekEnd) ? "last" : null
    if (isOverdue(t, day)) {
      const o = out[block.id].overdue
      o.count += 1
      o.urgent ||= starred || !!deadline
      continue
    }
    // Planned for later: here only when its deadline comes before the next focus.
    if (planned !== day && !(deadline && due! >= day)) continue
    const sub = t.projects.find((p) => p.projectId === block.projectId) ? null : t.projects.find((p) => p.project.parentId === block.projectId)?.project.name ?? null
    const list = found.get(block.id) ?? []
    list.push({ item: { id: t.id, title: t.title, project: sub, routine: !!t.routineId, starred, due, deadline, urgent: starred || !!deadline }, rank: t.rank ?? NEW_TASK_RANK, createdAt: dayStamp(t.createdAt) })
    found.set(block.id, list)
  }
  const place = (x: FocusTask) => (x.starred ? 0 : x.deadline === "today" ? 1 : x.deadline === "last" ? 2 : 3)
  for (const [id, list] of found) {
    list.sort((a, b) => place(a.item) - place(b.item) || b.rank - a.rank || b.createdAt.localeCompare(a.createdAt))
    out[id].tasks = list.map((x) => x.item)
  }
  return out
}

const dayStamp = (v: string | Date) => (v instanceof Date ? v.toISOString() : v)

/**
 * Where "Not today" sends a focus with no other day planned: the next weekday
 * that has focus planned, else next Monday (weekends stay free).
 */
export function nextFocusDay(day: string, plannedDays: string[]): string {
  const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
  for (let i = 1; i <= 7; i++) {
    const d = addDaysTo(day, i)
    if (weekday(d) % 6 !== 0 && plannedDays.includes(d)) return d
  }
  return addDaysTo(day, ((8 - weekday(day)) % 7) || 7)
}
