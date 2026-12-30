/**
 * Today's tasks card (HOME-01). Pure, client-safe.
 *
 * The same rules as the Kanban (`boardDay`, `isOverdue`, scheduled-date
 * mode): my open tasks of today plus the overdue ones, and the follow-ups
 * only once they are overdue (muted, they wait on someone else). Starred
 * first, then overdue (oldest first), then the rest in the hidden order (TSK-22).
 */

import { boardDay, isFollowUp, isOverdue, isStarred } from "./follow-ups"
import { NEW_TASK_RANK } from "./task-rank"

interface TodayTaskLike {
  status: string
  scheduledDate?: string | Date | null
  dueDate?: string | Date | null
  starredOn?: string | Date | null
  assigneePersonId?: string | null
  createdAt?: string | Date
  rank?: number
}

export function isTodayTask(task: TodayTaskLike, today: string): boolean {
  if (task.status !== "NOT_DONE") return false
  if (isFollowUp(task)) return isOverdue(task, today)
  const day = boardDay(task)
  return !!day && day <= today
}

export function todayTasks<T extends TodayTaskLike>(tasks: T[], today: string): { tasks: T[]; today: number; overdue: number } {
  const list = tasks.filter((t) => isTodayTask(t, today))
  const rank = (t: T) => (!isFollowUp(t) && isStarred(t) ? 0 : isOverdue(t, today) ? 1 : 2)
  list.sort((a, b) =>
    rank(a) - rank(b)
    || (boardDay(a) ?? "").localeCompare(boardDay(b) ?? "")
    || (b.rank ?? NEW_TASK_RANK) - (a.rank ?? NEW_TASK_RANK)
    || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")),
  )
  const overdue = list.filter((t) => isOverdue(t, today)).length
  return { tasks: list, today: list.length - overdue, overdue }
}
