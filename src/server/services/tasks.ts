/**
 * Tasks service — the one write path for Task (AUD-22).
 *
 * Every create/update/archive sets the dates through ./dates (midnight UTC),
 * validates relation ids against the workspace, sets `source` and journals.
 */

import { NEW_TASK_RANK, rankForPriority } from "@/lib/task-rank"
import { leafProjectIds } from "./project-leaf"
import type { CreatedVia } from "@/lib/created-via"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { commentAuthor } from "@/lib/comment-author"
import { assertOwned } from "@/lib/workspace-guard"
import {
  addDaysTo, dayOf, defaultRemindDay, followUpTaskTitle, REMIND_AFTER_NUDGE_DAYS,
  REVIEW_ACTIONS, type ReviewAction, type ReviewDecision,
} from "@/lib/follow-ups"
import { dateOnlyString, dayRange, optionalDateOnly, toDateOnly } from "./dates"
import { workspaceToday } from "./workspace-day"
import { invalid, notFound } from "./errors"
import { syncTrackStatus } from "./tracks"
import { generateSoon, shiftRoutineTo, skipRoutineOccurrences } from "./routines"

/** The shape every task response includes. */
export const taskInclude = {
  projects: { include: { project: { include: { parent: { select: { id: true, name: true } } } } } },
  people: { include: { person: { select: { id: true, name: true, threeLetterCode: true, avatarUrl: true } } } },
  assignee: { select: { id: true, name: true, threeLetterCode: true, avatarUrl: true, email: true, phone: true } },
  agreedInNote: { select: { id: true, title: true, date: true } },
  followUpOf: { select: { id: true, title: true, status: true, assigneePersonId: true, assignee: { select: { id: true, name: true } } } },
  postponements: { select: { kind: true } },
  // TRK-01: the card's "PostHog · 3/6" label; total = steps not cancelled.
  track: { select: { id: true, name: true, shortName: true, status: true, _count: { select: { tasks: { where: { archivedAt: null } } } } } },
  // TSK-20: the dated comments that replaced the description, newest first.
  comments: { where: { archivedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, text: true, author: true, createdAt: true, editedAt: true } },
} as const

/** A description sent on create/update becomes a comment (empty is ignored). */
const commentFrom = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 20000) : null)

/** Kinds of TaskPostponement rows (TSK-10). */
export type PostponementKind = "WORKED" | "POSTPONED" | "SNOOZED" | "REPLANNED"

/**
 * Replaces the raw postponement rows with the two counters the card and the
 * dialog show ("worked 2×", "postponed 3×"). Snoozes of a follow-up are not
 * my postponements and are not counted (spec 2.1b).
 */
export function withCounters<T extends { postponements?: { kind: PostponementKind | string }[] }>(task: T) {
  const { postponements, ...rest } = task
  const rows = postponements ?? []
  return {
    ...rest,
    workedCount: rows.filter((r) => r.kind === "WORKED").length,
    postponedCount: rows.filter((r) => r.kind === "POSTPONED").length,
    // TRK-01: moved by its track, not by me.
    replannedCount: rows.filter((r) => r.kind === "REPLANNED").length,
  }
}

/** "today" sent by the client (its calendar day) or the workspace's day (its time zone). */
async function todayOf(workspaceId: string, today?: string | null): Promise<Date> {
  return toDateOnly(today || (await workspaceToday(workspaceId)))!
}

const PRIORITIES = ["HIGH", "MEDIUM", "LOW", "NONE"] as const
type Priority = (typeof PRIORITIES)[number]
const STATUSES = ["DONE", "NOT_DONE"] as const
type Status = (typeof STATUSES)[number]

function parsePriority(v: unknown): Priority | undefined {
  if (v === undefined || v === null || v === "") return undefined
  if ((PRIORITIES as readonly unknown[]).includes(v)) return v as Priority
  throw invalid(`Invalid priority: ${String(v)}`)
}

function parseStatus(v: unknown): Status | undefined {
  if (v === undefined) return undefined
  if ((STATUSES as readonly unknown[]).includes(v)) return v as Status
  throw invalid(`Invalid status: ${String(v)}`)
}

/** "human" (the user's own tasks, shown by default) or "agent" (hidden). */
export type TaskSource = "human" | "agent"

export interface TaskInput {
  title: string
  description?: string | null
  priority?: string | null
  dueDate?: string | Date | null
  scheduledDate?: string | Date | null
  projectIds?: string[]
  /** Absent: seeded from the projects' members. An empty list is honoured. */
  personIds?: string[]
  noteId?: string | null
  source?: TaskSource
  /** Follow-up: the person who delivers it (null/absent = me). */
  assigneePersonId?: string | null
  /** Follow-up: the note (meeting) where it was agreed. */
  agreedInNoteId?: string | null
  /** My task created to chase this follow-up. */
  followUpOfId?: string | null
  /** How it was created (APP default; MCP shows a badge). */
  createdVia?: CreatedVia
  /**
   * Create it already starred (important). Only for my own task; ignored on
   * a follow-up.
   */
  starred?: boolean
  /** The client's calendar day, used with `starred`. */
  today?: string | null
}

export async function createTask(workspaceId: string, input: TaskInput, journalMeta: Record<string, unknown> = {}) {
  if (typeof input.title !== "string" || !input.title.trim()) throw invalid("Title is required")
  const projectIds = await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", input.projectIds))
  const explicitPeople = Array.isArray(input.personIds) ? await assertOwned(workspaceId, "person", input.personIds) : null
  const [noteId] = await assertOwned(workspaceId, "note", input.noteId)
  const [assigneePersonId] = await assertOwned(workspaceId, "person", input.assigneePersonId)
  const [agreedInNoteId] = await assertOwned(workspaceId, "note", input.agreedInNoteId)
  const [followUpOfId] = await assertOwned(workspaceId, "task", input.followUpOfId)

  // People explicitly sent win. Only when the field is absent do we seed from
  // the projects' members — so clearing the list is honoured. The person who
  // delivers a follow-up is its assignee, not one of the people involved.
  let personIds: string[] = explicitPeople ?? []
  if (!explicitPeople && projectIds.length > 0) {
    const members = await prisma.projectPerson.findMany({
      where: { projectId: { in: projectIds }, project: { workspaceId }, person: { workspaceId } },
      select: { personId: true },
    })
    personIds = [...new Set(members.map((m) => m.personId))]
  }
  if (assigneePersonId) personIds = personIds.filter((id) => id !== assigneePersonId)

  const source = input.source ?? "human"
  // The star (important) is only for my own tasks; dropped on a follow-up (never an error).
  const starredOn = input.starred && !assigneePersonId ? await todayOf(workspaceId, input.today) : null
  const task = await prisma.task.create({
    data: {
      workspaceId,
      title: input.title,
      // TSK-20: the description becomes the first comment.
      ...(commentFrom(input.description) && { comments: { create: { text: commentFrom(input.description)!, author: commentAuthor(input.createdVia) } } }),
      // A follow-up is not my work: no priority (and no star).
      priority: assigneePersonId ? "NONE" : parsePriority(input.priority) ?? "NONE",
      // TSK-22: the hidden order; a priority given (e.g. by Claude) sets it.
      rank: assigneePersonId ? NEW_TASK_RANK : rankForPriority(parsePriority(input.priority)),
      dueDate: toDateOnly(input.dueDate),
      scheduledDate: toDateOnly(input.scheduledDate),
      source,
      noteId: noteId ?? null,
      assigneePersonId: assigneePersonId ?? null,
      agreedInNoteId: agreedInNoteId ?? null,
      followUpOfId: followUpOfId ?? null,
      createdVia: input.createdVia ?? "APP",
      ...(starredOn && { starredOn }),
      projects: projectIds.length ? { create: projectIds.map((projectId) => ({ projectId })) } : undefined,
      people: personIds.length ? { create: personIds.map((personId) => ({ personId })) } : undefined,
    },
    include: taskInclude,
  })

  await logJournalEntry(workspaceId, "CREATED", "TASK", task.id, {
    title: task.title,
    ...(source !== "human" && { source }),
    ...(assigneePersonId && { kind: "follow-up", assigneePersonId }),
    ...(followUpOfId && { followUpOfId }),
    ...(starredOn && { starred: dateOnlyString(starredOn) }),
    ...journalMeta,
  })
  return task
}

export interface TaskUpdate {
  title?: string
  /** TSK-20: added as a new comment (there is no description any more). */
  description?: string | null
  /** Who sends the update: "MCP" marks the comment as Claude's. */
  createdVia?: string | null
  status?: string
  priority?: string | null
  /** TSK-22: the hidden order score (higher first). */
  rank?: number | null
  dueDate?: string | Date | null
  scheduledDate?: string | Date | null
  projectIds?: string[]
  personIds?: string[]
  /**
   * How a new scheduledDate is recorded (TSK-10):
   * "worked_on" — worked on it, resume on <scheduledDate> (always a WORKED row);
   * "postpone" / "snooze" — only moved it (always a POSTPONED / SNOOZED row).
   * Absent: a forward move (drag) is a postponement, or a snooze for a follow-up.
   */
  action?: string
  /** Optional "what I did" (worked_on) or reason, kept on the row and in the journal. */
  note?: string | null
  /** Follow-up assignee; null converts a follow-up into my task. */
  assigneePersonId?: string | null
  agreedInNoteId?: string | null
  /**
   * RTN-02, a routine task moved to its next occurrence's day or later:
   * "skip" (default: it covers the next ones) or "shift" (the routine
   * restarts from the new day).
   */
  routineMode?: string | null
}

/**
 * Partial update of an active (not archived) task. Returns the task and
 * `deduplicated` when a routine task was archived instead of rescheduled onto
 * a day that already has the same routine's task (its other fields are still
 * saved).
 */
const isFiniteRank = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)

/** TSK-22: several tasks' hidden order at once (a move can spread a tie). */
export async function setTaskRanks(workspaceId: string, ranks: Record<string, unknown>): Promise<number> {
  const entries = Object.entries(ranks).filter((e): e is [string, number] => isFiniteRank(e[1])).slice(0, 500)
  if (!entries.length) throw invalid("Give the ranks")
  const res = await prisma.$transaction(entries.map(([id, rank]) => prisma.task.updateMany({ where: { id, workspaceId }, data: { rank } })))
  // A routine keeps the place given to one of its tasks: the open and the next ones follow.
  const ofRoutine = await prisma.task.findMany({ where: { workspaceId, id: { in: entries.map(([id]) => id) }, routineId: { not: null } }, select: { id: true, routineId: true } })
  for (const t of ofRoutine) {
    await prisma.routine.updateMany({ where: { id: t.routineId!, workspaceId }, data: { rank: ranks[t.id] as number } })
    await prisma.task.updateMany({ where: { workspaceId, routineId: t.routineId, status: "NOT_DONE", archivedAt: null }, data: { rank: ranks[t.id] as number } })
  }
  return res.reduce((n, r) => n + r.count, 0)
}

export async function updateTask(workspaceId: string, id: string, body: TaskUpdate) {
  const existing = await prisma.task.findFirst({ where: { id, workspaceId, archivedAt: null } })
  if (!existing) throw notFound()

  const projectIds = body.projectIds ? await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", body.projectIds)) : null
  const personIds = body.personIds ? await assertOwned(workspaceId, "person", body.personIds) : null
  const status = parseStatus(body.status)
  const priority = body.priority === undefined ? undefined : parsePriority(body.priority) ?? "NONE"
  const dueDate = optionalDateOnly(body.dueDate)
  const scheduledDate = optionalDateOnly(body.scheduledDate)
  const assigneePersonId = body.assigneePersonId === undefined
    ? undefined
    : (await assertOwned(workspaceId, "person", body.assigneePersonId))[0] ?? null
  const agreedInNoteId = body.agreedInNoteId === undefined
    ? undefined
    : (await assertOwned(workspaceId, "note", body.agreedInNoteId))[0] ?? null
  const action = body.action
  if (action !== undefined && !["worked_on", "postpone", "snooze"].includes(action)) throw invalid(`Invalid action: ${action}`)
  if (action && !scheduledDate) throw invalid("scheduledDate is required for this action")
  const isFollowUpTask = !!(assigneePersonId === undefined ? existing.assigneePersonId : assigneePersonId)
  // Re-sending the current status is a no-op: it must not move completedAt.
  const statusChanged = status !== undefined && status !== existing.status

  // Every field except the scheduled day, shared by both paths below.
  const fields = {
    ...(body.title !== undefined && { title: body.title }),
    // TSK-20: a description sent here is added as a new comment.
    ...(commentFrom(body.description) && { comments: { create: { text: commentFrom(body.description)!, author: commentAuthor(body.createdVia) } } }),
    ...(statusChanged && { status, completedAt: status === "DONE" ? new Date() : null }),
    ...(priority !== undefined && { priority }),
    // TSK-22: a priority set later (Claude, voice) moves the hidden order too.
    ...(priority !== undefined && !isFiniteRank(body.rank) && { rank: rankForPriority(priority) }),
    ...(isFiniteRank(body.rank) && { rank: body.rank }),
    ...(dueDate !== undefined && { dueDate }),
    ...(projectIds && { projects: { deleteMany: {}, create: projectIds.map((projectId) => ({ projectId })) } }),
    ...(personIds && { people: { deleteMany: {}, create: personIds.map((personId) => ({ personId })) } }),
    ...(assigneePersonId !== undefined && { assigneePersonId }),
    ...(assigneePersonId && { priority: "NONE" as const, starredOn: null }),
    ...(agreedInNoteId !== undefined && { agreedInNoteId }),
  }

  // Deduplicate routine tasks on reschedule: when the target day already has
  // an active task of the same routine, this one is a stale overdue copy. It
  // is archived, but the rest of the PATCH (title, status…) still applies.
  if (scheduledDate && existing.routineId) {
    const duplicate = await prisma.task.findFirst({
      where: {
        id: { not: id },
        workspaceId,
        routineId: existing.routineId,
        status: "NOT_DONE",
        archivedAt: null,
        scheduledDate: dayRange(scheduledDate),
      },
      select: { id: true },
    })
    if (duplicate) {
      const archived = await prisma.task.update({ where: { id }, data: { ...fields, archivedAt: new Date() }, include: taskInclude })
      await logJournalEntry(workspaceId, "ARCHIVED", "TASK", id, { title: archived.title, reason: "routine-dedup", duplicateOf: duplicate.id })
      return { task: archived, deduplicated: true as const }
    }
  }

  // Postponement: the scheduled day moves forward (or an unscheduled task gets
  // one). An explicit action always records its row, even on the same day.
  const movedForward = !!scheduledDate && (!existing.scheduledDate || scheduledDate > existing.scheduledDate)
  const kind: PostponementKind | null =
    action === "worked_on" ? "WORKED"
    : action === "snooze" ? "SNOOZED"
    : action === "postpone" ? (isFollowUpTask ? "SNOOZED" : "POSTPONED")
    : movedForward ? (isFollowUpTask ? "SNOOZED" : "POSTPONED")
    : null
  const note = typeof body.note === "string" && body.note.trim() ? body.note.trim() : null

  const task = await prisma.task.update({
    where: { id },
    data: { ...fields, ...(scheduledDate !== undefined && { scheduledDate }) },
    include: taskInclude,
  })
  if (statusChanged) await syncTrackStatus(existing.trackId)
  // RTN-02: a routine task moved later covers the occurrences it passes, or shifts the routine.
  if (existing.routineId && scheduledDate && existing.status === "NOT_DONE" && (!existing.scheduledDate || scheduledDate > existing.scheduledDate)) {
    if (body.routineMode === "shift") await shiftRoutineTo(workspaceId, existing, scheduledDate)
    else await skipRoutineOccurrences(workspaceId, existing, scheduledDate)
  }
  // RTN-02 "after I finish": ticking it off makes the next one.
  if (statusChanged && status === "DONE" && existing.routineId) generateSoon(existing.routineId)

  if (kind) {
    try {
      await prisma.taskPostponement.create({
        data: { taskId: id, workspaceId, fromDate: existing.scheduledDate ?? null, toDate: scheduledDate!, kind, note },
      })
      // The response's counters include the row just written.
      task.postponements.push({ kind })
    } catch {
      // Postponement tracking is non-critical
    }
  }

  const nextDate = dateOnlyString(scheduledDate ?? null)
  if (statusChanged && status === "DONE") {
    await logJournalEntry(workspaceId, "COMPLETED", "TASK", id, {
      title: task.title,
      ...(isFollowUpTask && { kind: "follow-up", delivered: true }),
    })
  } else if (kind === "WORKED") {
    await logJournalEntry(workspaceId, "EDITED", "TASK", id, { title: task.title, action: "worked_on", nextDate, ...(note && { note }) })
  } else if (kind) {
    await logJournalEntry(workspaceId, "EDITED", "TASK", id, {
      title: task.title, action: kind === "SNOOZED" ? "snoozed" : "postponed", nextDate, ...(note && { note }),
    })
  } else if (assigneePersonId !== undefined && assigneePersonId !== existing.assigneePersonId) {
    await logJournalEntry(workspaceId, "EDITED", "TASK", id, {
      title: task.title,
      action: assigneePersonId ? "made_follow_up" : "converted_to_task",
      ...(assigneePersonId && { assigneePersonId }),
    })
  } else {
    await logJournalEntry(workspaceId, "EDITED", "TASK", id, { title: task.title })
  }

  return { task, deduplicated: false as const }
}

/** Archives a task (soft delete). Archiving an archived task changes nothing. */
/** Brings an archived task back (undo of an agent's archive, SET-01). */
export async function restoreTask(workspaceId: string, id: string) {
  const existing = await prisma.task.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()
  if (!existing.archivedAt) return existing
  const task = await prisma.task.update({ where: { id }, data: { archivedAt: null } })
  await logJournalEntry(workspaceId, "ACTIVATED", "TASK", id, { title: existing.title, action: "restored" })
  return task
}

export async function archiveTask(workspaceId: string, id: string, opts: { reason?: "cancelled" | null } = {}) {
  const existing = await prisma.task.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()
  if (existing.archivedAt) return existing
  const task = await prisma.task.update({ where: { id }, data: { archivedAt: new Date() } })
  await syncTrackStatus(existing.trackId)
  await logJournalEntry(workspaceId, "ARCHIVED", "TASK", id, {
    title: existing.title,
    ...(opts.reason === "cancelled" && { reason: "cancelled" }),
  })
  return task
}

// ─── Follow-ups (spec 2.1b) ───────────────────────────────

async function findTask(workspaceId: string, id: string) {
  const task = await prisma.task.findFirst({ where: { id, workspaceId, archivedAt: null }, include: { assignee: { select: { id: true, name: true } } } })
  if (!task) throw notFound()
  return task
}

async function findFollowUp(workspaceId: string, id: string) {
  const task = await findTask(workspaceId, id)
  if (!task.assigneePersonId) throw invalid("Not a follow-up")
  return task
}

export interface FollowUpInput {
  title: string
  assigneePersonId: string
  description?: string | null
  /** The deadline the person agreed to (optional). */
  dueDate?: string | null
  /** When to remind me; default the day after the deadline, or in 14 days. */
  remindOn?: string | null
  projectIds?: string[]
  /** People involved besides the assignee. */
  personIds?: string[]
  agreedInNoteId?: string | null
  /** The note it was created from: lists it under that note's tasks. */
  noteId?: string | null
  source?: TaskSource
  /** The client's calendar day, for the default reminder. */
  today?: string | null
  createdVia?: CreatedVia
}

/** Something someone else is going to deliver to me. */
export async function createFollowUp(workspaceId: string, input: FollowUpInput, journalMeta: Record<string, unknown> = {}) {
  if (!input.assigneePersonId) throw invalid("A follow-up needs the person who delivers it")
  const today = dateOnlyString(await todayOf(workspaceId, input.today))!
  const due = dayOf(toDateOnly(input.dueDate))
  const remindOn = input.remindOn ? dayOf(toDateOnly(input.remindOn))! : defaultRemindDay(due, today)
  return createTask(workspaceId, {
    title: input.title,
    description: input.description,
    dueDate: due,
    scheduledDate: remindOn,
    projectIds: input.projectIds,
    personIds: input.personIds ?? [],
    assigneePersonId: input.assigneePersonId,
    agreedInNoteId: input.agreedInNoteId,
    noteId: input.noteId,
    source: input.source,
    createdVia: input.createdVia,
  }, journalMeta)
}

/** Checkbox on a follow-up card: it arrived. */
export async function markDelivered(workspaceId: string, id: string) {
  await findFollowUp(workspaceId, id)
  return (await updateTask(workspaceId, id, { status: "DONE" })).task
}

/** More time for a follow-up (records a SNOOZED row). */
export async function snooze(workspaceId: string, id: string, date: string, note?: string | null) {
  await findFollowUp(workspaceId, id)
  return (await updateTask(workspaceId, id, { scheduledDate: date, action: "snooze", note })).task
}

/**
 * I chased the person (WhatsApp / email): count it and remind me again in
 * three days if it still hasn't arrived.
 */
export async function nudge(workspaceId: string, id: string, channel: string, today?: string | null) {
  const existing = await findFollowUp(workspaceId, id)
  const day = dateOnlyString(await todayOf(workspaceId, today))!
  const next = toDateOnly(addDaysTo(day, REMIND_AFTER_NUDGE_DAYS))!
  const via = ["whatsapp", "email", "call"].includes(channel) ? channel : "other"
  const task = await prisma.task.update({
    where: { id },
    data: { nudgeCount: { increment: 1 }, scheduledDate: next },
    include: taskInclude,
  })
  try {
    await prisma.taskPostponement.create({
      data: { taskId: id, workspaceId, fromDate: existing.scheduledDate ?? null, toDate: next, kind: "SNOOZED", note: `Nudged via ${via}` },
    })
  } catch {
    // Postponement tracking is non-critical
  }
  await logJournalEntry(workspaceId, "EDITED", "TASK", id, { title: task.title, action: "nudged", channel: via, nudgeCount: task.nudgeCount, nextDate: dateOnlyString(next) })
  return task
}

/** "+ Create follow-up": my own task, scheduled today, linked to the follow-up. */
export async function createFollowUpTask(workspaceId: string, followUpId: string, today?: string | null) {
  const followUp = await findFollowUp(workspaceId, followUpId)
  const links = await prisma.task.findFirst({
    where: { id: followUpId, workspaceId },
    select: { projects: { select: { projectId: true } } },
  })
  return createTask(workspaceId, {
    title: followUpTaskTitle(followUp.assignee?.name ?? "them", followUp.title),
    scheduledDate: dateOnlyString(await todayOf(workspaceId, today)),
    projectIds: links?.projects.map((p) => p.projectId) ?? [],
    personIds: followUp.assigneePersonId ? [followUp.assigneePersonId] : [],
    followUpOfId: followUpId,
    source: followUp.source === "agent" ? "agent" : "human",
  }, { origin: "follow-up" })
}

/** "Convert to my task": I'll do it myself; the person stays linked. */
export async function convertToMyTask(workspaceId: string, id: string) {
  const existing = await findFollowUp(workspaceId, id)
  const linked = await prisma.taskPerson.findMany({ where: { taskId: id }, select: { personId: true } })
  const personIds = [...new Set([...linked.map((l) => l.personId), existing.assigneePersonId!])]
  return (await updateTask(workspaceId, id, { assigneePersonId: null, personIds })).task
}

// ─── My tasks (TSK-10, TSK-12) ────────────────────────────

/** "Worked on it, resume on <nextDate>" (WORKED row; the note goes to the journal). */
export async function workedOn(workspaceId: string, id: string, nextDate: string, note?: string | null, routineMode?: string | null) {
  const existing = await findTask(workspaceId, id)
  if (existing.assigneePersonId) throw invalid("A follow-up is not your work: snooze it instead")
  return (await updateTask(workspaceId, id, { scheduledDate: nextDate, action: "worked_on", note, routineMode })).task
}

/** Only moved it (POSTPONED row, or SNOOZED for a follow-up). Dragging a card does the same. */
export async function postpone(workspaceId: string, id: string, date: string, routineMode?: string | null) {
  await findTask(workspaceId, id)
  return (await updateTask(workspaceId, id, { scheduledDate: date, action: "postpone", routineMode })).task
}

/** The star, "important": `day` is when it was given; null removes it. */
export async function setStar(workspaceId: string, id: string, day: string | null) {
  const existing = await findTask(workspaceId, id)
  if (day && existing.assigneePersonId) throw invalid("Follow-ups have no star")
  const starredOn = day ? toDateOnly(day) : null
  const task = await prisma.task.update({ where: { id }, data: { starredOn }, include: taskInclude })
  await logJournalEntry(workspaceId, "EDITED", "TASK", id, {
    title: task.title, action: starredOn ? "starred" : "unstarred", ...(starredOn && { day: dateOnlyString(starredOn) }),
  })
  return task
}

// ─── Review overdue (TSK-11) ──────────────────────────────

export { REVIEW_ACTIONS, type ReviewAction, type ReviewDecision }

export type ReviewResult = { id: string; ok: true } | { id: string; ok: false; error: string }

/**
 * Applies the morning review, one decision per overdue task, each journaled
 * with the same kinds as TSK-10. A failing decision does not stop the others.
 */
export async function applyReview(workspaceId: string, decisions: ReviewDecision[], today?: string | null) {
  if (!Array.isArray(decisions)) throw invalid("decisions must be a list")
  const day = dateOnlyString(await todayOf(workspaceId, today))!
  const results: ReviewResult[] = []
  for (const d of decisions) {
    try {
      if (!d || typeof d.id !== "string") throw invalid("Each decision needs an id")
      if (!REVIEW_ACTIONS.includes(d.action)) throw invalid(`Invalid action: ${String(d.action)}`)
      const date = d.date || day
      switch (d.action) {
        case "done": {
          const t = await findTask(workspaceId, d.id)
          if (t.assigneePersonId) throw invalid("Use delivered for a follow-up")
          await updateTask(workspaceId, d.id, { status: "DONE" })
          break
        }
        case "worked": await workedOn(workspaceId, d.id, date); break
        case "postpone": await postpone(workspaceId, d.id, date); break
        case "delivered": await markDelivered(workspaceId, d.id); break
        case "snooze": await snooze(workspaceId, d.id, date); break
        // Cancelled: no longer needed. Archived (soft delete) with the reason in the journal.
        case "cancel": await archiveTask(workspaceId, d.id, { reason: "cancelled" }); break
        case "follow_up_task": {
          await createFollowUpTask(workspaceId, d.id, day)
          // The follow-up itself leaves the overdue column until tomorrow.
          await snooze(workspaceId, d.id, addDaysTo(day, 1), "Follow-up task created")
          break
        }
      }
      results.push({ id: d.id, ok: true })
    } catch (err) {
      results.push({ id: d?.id ?? "", ok: false, error: err instanceof Error ? err.message : "failed" })
    }
  }
  return { applied: results.filter((r) => r.ok).length, results }
}

// ─── History (follow-up detail dialog) ────────────────────

export type HistoryEvent = { at: string; label: string }

type HistorySource = {
  createdAt: Date
  dueDate: Date | null
  completedAt: Date | null
  status: string
  agreedInNote: { title: string; date: Date | null } | null
  postponements: { kind: string; toDate: Date; note: string | null; postponedAt: Date }[]
  followUpTasks: { title: string; createdAt: Date }[]
}

const fmtDay = (d: Date | string) =>
  new Date(typeof d === "string" ? `${d}T00:00:00Z` : d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

/** Pure: the "History" box of the follow-up dialog, oldest first. */
export function buildHistory(t: HistorySource, today: string): HistoryEvent[] {
  const events: HistoryEvent[] = []
  const created = t.agreedInNote?.date ?? t.createdAt
  events.push({
    at: created.toISOString(),
    label: t.agreedInNote ? `Agreed in "${t.agreedInNote.title}"` : "Agreed",
  })
  const due = dayOf(t.dueDate)
  if (due && due < today && !(t.completedAt && dayOf(t.completedAt)! <= due)) {
    events.push({ at: `${addDaysTo(due, 1)}T00:00:00.000Z`, label: "Deadline passed" })
  }
  for (const p of t.postponements) {
    const to = fmtDay(p.toDate)
    const label =
      p.kind === "WORKED" ? `Worked on it, resume ${to}`
      : p.kind === "SNOOZED" ? (p.note?.startsWith("Nudged") ? `${p.note}, remind ${to}` : `Snoozed until ${to}`)
      : `Postponed to ${to}`
    events.push({ at: p.postponedAt.toISOString(), label: p.note && !p.note.startsWith("Nudged") && p.kind !== "SNOOZED" ? `${label} · ${p.note}` : label })
  }
  for (const f of t.followUpTasks) events.push({ at: f.createdAt.toISOString(), label: `Follow-up task created: "${f.title}"` })
  if (t.status === "DONE" && t.completedAt) events.push({ at: t.completedAt.toISOString(), label: "Delivered" })
  return events.sort((a, b) => a.at.localeCompare(b.at))
}

export async function taskHistory(workspaceId: string, id: string, today?: string | null) {
  const task = await prisma.task.findFirst({
    where: { id, workspaceId },
    select: {
      createdAt: true, dueDate: true, completedAt: true, status: true,
      agreedInNote: { select: { title: true, date: true } },
      postponements: { select: { kind: true, toDate: true, note: true, postponedAt: true }, orderBy: { postponedAt: "asc" } },
      followUpTasks: { where: { workspaceId, archivedAt: null }, select: { title: true, createdAt: true } },
    },
  })
  if (!task) throw notFound()
  return buildHistory(task, dateOnlyString(await todayOf(workspaceId, today))!)
}
