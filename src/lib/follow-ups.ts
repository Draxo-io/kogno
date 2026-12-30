/**
 * Follow-ups and the day star — rules shared by the service layer and the UI
 * (spec 2.1b and TSK-12). Pure functions on "YYYY-MM-DD" calendar days, no I/O.
 *
 * A follow-up is a Task with `assigneePersonId`: someone else delivers it to
 * me. Its `dueDate` is the deadline they agreed to, its `scheduledDate` the
 * day I want to be reminded ("remind me"). States:
 *   open      status NOT_DONE, not archived
 *   delivered status DONE
 *   cancelled archived with reason "cancelled"
 *   snoozed   scheduledDate moved forward + a SNOOZED TaskPostponement row
 */

const DAY_MS = 86_400_000

/** No deadline agreed: remind me in two weeks (spec 2.1b). */
export const REMIND_WITHOUT_DEADLINE_DAYS = 14
/** After a nudge, remind me again in three days if it hasn't arrived. */
export const REMIND_AFTER_NUDGE_DAYS = 3

/** "YYYY-MM-DD" of a local Date (the user's calendar day). */
export function localDayString(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/** The calendar day of a stored date or ISO string ("2026-10-05T00:00:00.000Z" → "2026-10-05"). */
export function dayOf(value: string | Date | null | undefined): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return value.slice(0, 10)
}

/** Adds whole days to a "YYYY-MM-DD" day. */
export function addDaysTo(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.round((b - a) / DAY_MS)
}

// ─── Review overdue (TSK-11), shared by the UI and the service ─

export type ReviewAction = "done" | "worked" | "postpone" | "delivered" | "snooze" | "follow_up_task" | "cancel"
export const REVIEW_ACTIONS: readonly ReviewAction[] = ["done", "worked", "postpone", "delivered", "snooze", "follow_up_task", "cancel"]

export interface ReviewDecision {
  id: string
  action: ReviewAction
  /** Worked / postpone / snooze: the new day (default today). */
  date?: string | null
}

// ─── The board day and "overdue" (one definition) ─────────

/** Which date places a task on the board: "Scheduled for" or "Due date". */
export type DateMode = "scheduledDate" | "dueDate"

/**
 * The day a task sits on in the board: its scheduled day (falling back to its
 * deadline) in "Scheduled for" mode, its deadline (falling back to its
 * scheduled day) in "Due date" mode. null = no date (Inbox).
 */
export function boardDay(
  task: { scheduledDate?: string | Date | null; dueDate?: string | Date | null },
  mode: DateMode = "scheduledDate",
): string | null {
  return mode === "dueDate"
    ? dayOf(task.dueDate ?? null) ?? dayOf(task.scheduledDate ?? null)
    : dayOf(task.scheduledDate ?? null) ?? dayOf(task.dueDate ?? null)
}

/**
 * The single "overdue" rule (Kanban column, Review overdue): open, and its
 * board day is before today. The MCP briefing uses the same rule for the
 * default mode in SQL: `status = 'NOT_DONE' AND COALESCE("scheduledDate",
 * "dueDate") < <today>` (mcp-server/src/server.ts, get_full_briefing).
 */
export function isOverdue(
  task: { status?: string; scheduledDate?: string | Date | null; dueDate?: string | Date | null; track?: { status?: string } | null },
  today: string,
  mode: DateMode = "scheduledDate",
): boolean {
  if (task.status === "DONE") return false
  // TRK-01: a paused track's steps wait; they are not late.
  if (task.track?.status === "PAUSED") return false
  const day = boardDay(task, mode)
  return !!day && day < today
}

/**
 * When to remind me of a new follow-up: the day after their deadline, or in
 * two weeks when no deadline was agreed (mockup nova-tarefa B).
 */
export function defaultRemindDay(dueDay: string | null | undefined, today: string): string {
  if (dueDay) {
    const next = addDaysTo(dueDay, 1)
    return next < today ? today : next
  }
  return addDaysTo(today, REMIND_WITHOUT_DEADLINE_DAYS)
}

export function isFollowUp(task: { assigneePersonId?: string | null }): boolean {
  return !!task.assigneePersonId
}

/** The star marks a task as important until it is done or the star is removed (TDY-02; TSK-12's expired at midnight). */
export function isStarred(task: { starredOn?: string | Date | null }): boolean {
  return !!task.starredOn
}

/** Days a follow-up is past the deadline the person agreed to (0 when not late). */
export function lateDays(task: { dueDate?: string | Date | null }, today: string): number {
  const due = dayOf(task.dueDate ?? null)
  if (!due) return 0
  return Math.max(0, daysBetween(due, today))
}

/** Title of my task created to chase a follow-up. */
export function followUpTaskTitle(personName: string, title: string): string {
  return `Follow up ${personName}: ${title}`
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name
}

/** Pre-filled nudge text (English UI, X-01); the user edits it in WhatsApp / the mail app. */
export function nudgeText(personName: string, title: string, dueDay?: string | null): string {
  const when = dueDay ? ` (we said ${new Date(`${dueDay}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })})` : ""
  return `Hi ${firstName(personName)}, just checking in on "${title}"${when}. Any news?`
}

/** wa.me link with the pre-filled text; null when the person has no usable phone. */
export function whatsappUrl(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "")
  if (digits.length < 8) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}

export function mailtoUrl(email: string | null | undefined, subject: string, body: string): string | null {
  if (!email || !email.includes("@")) return null
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
