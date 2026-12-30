/**
 * TSK-22: the hidden order of a project's tasks. Each task has a score
 * (`rank`, higher first, ties newest first); the user only sees the order and
 * moves a task with ▲/▼ or by dragging it. A new task starts at 50; the
 * migration seeded High 80, Medium 70, Low 60, none 40. Pure, client-safe.
 */

export const NEW_TASK_RANK = 50

const PRIORITY_RANK: Record<string, number> = { HIGH: 80, MEDIUM: 70, LOW: 60 }

/** The score a priority stands for (Claude can still say "high priority"). */
export function rankForPriority(priority: string | null | undefined): number {
  return PRIORITY_RANK[priority ?? ""] ?? NEW_TASK_RANK
}

export type Ranked = { id: string; rank: number; createdAt: string }

/** Higher score first; same score, the newest first. */
export function byRank(a: Ranked, b: Ranked): number {
  return b.rank - a.rank || b.createdAt.localeCompare(a.createdAt)
}

/**
 * The new scores after moving `list[from]` to position `to` of `list` (already
 * in display order). Usually only the moved task changes (the midpoint of its
 * new neighbours); when the neighbours share a score, that tied run is spread
 * out between its own neighbours so the new order holds.
 */
export function ranksForMove(list: Ranked[], from: number, to: number): Record<string, number> {
  if (from === to || from < 0 || from >= list.length) return {}
  const order = [...list]
  const [moved] = order.splice(from, 1)
  const at = Math.max(0, Math.min(to, order.length))
  order.splice(at, 0, moved)
  const above = order[at - 1]
  const below = order[at + 1]
  if (!above && !below) return {}
  if (!above) return { [moved.id]: below.rank + 1 }
  if (!below) return { [moved.id]: above.rank - 1 }
  if (above.rank > below.rank) return { [moved.id]: (above.rank + below.rank) / 2 }

  // Tie: spread the run of equal scores around the moved task.
  const t = above.rank
  let start = at - 1
  while (start > 0 && order[start - 1].rank === t) start--
  let end = at + 1
  while (end < order.length - 1 && order[end + 1].rank === t) end++
  const hi = start > 0 ? order[start - 1].rank : t + 1
  const lo = end < order.length - 1 ? order[end + 1].rank : t - 1
  const run = order.slice(start, end + 1)
  const out: Record<string, number> = {}
  run.forEach((r, k) => { out[r.id] = hi - ((k + 1) * (hi - lo)) / (run.length + 1) })
  return out
}
