/**
 * Routines service — the one write path for Routine (AUD-22).
 */

import { leafProjectIds } from "./project-leaf"
import type { CreatedVia } from "@/lib/created-via"
import { prisma } from "@/lib/prisma"
import { rankForPriority } from "@/lib/task-rank"
import { logJournalEntry } from "@/lib/journal"
import { assertOwned } from "@/lib/workspace-guard"
import { archiveFutureRoutineTasks, generateRoutineTasks } from "@/lib/routine-generator"
import { optionalDateOnly, toDateOnly, todayDateOnly } from "./dates"
import { invalid, notFound } from "./errors"

const PRIORITIES = ["HIGH", "MEDIUM", "LOW", "NONE"] as const
// WEEKDAY and CUSTOM are legacy values still present in old rows.
const REPEAT_TYPES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY", "WEEKDAY", "CUSTOM"] as const
const STATUSES = ["ACTIVE", "PAUSED"] as const
/** RTN-02: on fixed dates, or counted from the day the last one was done. */
const REPEAT_FROM = ["SCHEDULE", "COMPLETION"] as const

function oneOf<T extends readonly string[]>(list: T, v: unknown, what: string): T[number] | undefined {
  if (v === undefined) return undefined
  if ((list as readonly unknown[]).includes(v)) return v as T[number]
  throw invalid(`Invalid ${what}: ${String(v)}`)
}

function cleanDays(v: unknown): number[] {
  return Array.isArray(v) ? v.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6) : []
}

/** Fire-and-forget generation, as the routes have always done. */
export function generateSoon(routineId: string, opts?: { ignoreArchivedSince?: Date }) {
  generateRoutineTasks(routineId, opts).catch(() => {})
}

export interface RoutineInput {
  title: string
  description?: string | null
  priority?: string | null
  startDate?: string | Date | null
  endDate?: string | Date | null
  repeatType: string
  repeatInterval?: number | null
  repeatDays?: number[]
  repeatMonthBy?: string | null
  /** RTN-02: "SCHEDULE" (default) or "COMPLETION" (after I finish). */
  repeatFrom?: string | null
  /** TDY-02: its tasks are born starred. */
  important?: boolean
  projectIds?: string[]
  /** How it was created (APP default; MCP shows a badge). */
  createdVia?: CreatedVia
}

export async function createRoutine(workspaceId: string, input: RoutineInput) {
  if (typeof input.title !== "string" || !input.title.trim()) throw invalid("Title is required")
  const repeatType = oneOf(REPEAT_TYPES, input.repeatType, "repeat type")
  if (!repeatType) throw invalid("repeatType is required")
  const projectIds = await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", input.projectIds))

  const routine = await prisma.routine.create({
    data: {
      workspaceId,
      title: input.title,
      description: input.description ?? null,
      priority: oneOf(PRIORITIES, input.priority ?? undefined, "priority") ?? "NONE",
      startDate: toDateOnly(input.startDate) ?? todayDateOnly(),
      endDate: toDateOnly(input.endDate),
      repeatType,
      repeatInterval: input.repeatInterval ?? 1,
      repeatDays: cleanDays(input.repeatDays),
      repeatMonthBy: input.repeatMonthBy ?? null,
      repeatFrom: oneOf(REPEAT_FROM, input.repeatFrom ?? undefined, "repeat from") ?? "SCHEDULE",
      important: input.important === true,
      rank: rankForPriority(input.priority),
      createdVia: input.createdVia ?? "APP",
      projects: { create: projectIds.map((projectId) => ({ projectId })) },
    },
  })

  await logJournalEntry(workspaceId, "CREATED", "ROUTINE", routine.id, { title: routine.title })
  // Tasks for the next 14 days, right away
  generateSoon(routine.id)
  return routine
}

export interface RoutineUpdate {
  title?: string
  description?: string | null
  priority?: string
  status?: string
  startDate?: string | Date
  endDate?: string | Date | null
  repeatType?: string
  repeatInterval?: number
  repeatDays?: number[]
  repeatMonthBy?: string | null
  repeatFrom?: string
  /** TDY-02: stars its open tasks too (false removes the star). */
  important?: boolean
  /** Replaces the routine's projects; pending tasks follow. */
  projectIds?: string[]
}

export async function updateRoutine(workspaceId: string, id: string, body: RoutineUpdate) {
  const existing = await prisma.routine.findFirst({
    where: { id, workspaceId },
    include: { projects: { select: { projectId: true } } },
  })
  if (!existing) throw notFound()

  const newProjectIds = Array.isArray(body.projectIds) ? await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", body.projectIds)) : null
  const status = oneOf(STATUSES, body.status, "status")
  const startDate = optionalDateOnly(body.startDate)
  const important = typeof body.important === "boolean" && body.important !== existing.important ? body.important : undefined
  // The form sends the priority every time: only a new one moves the order.
  const rank = body.priority !== undefined && body.priority !== existing.priority ? rankForPriority(body.priority) : undefined
  const endDate = optionalDateOnly(body.endDate)

  const routine = await prisma.routine.update({
    where: { id },
    data: {
      ...(body.title !== undefined && { title: body.title }),
      ...(body.description !== undefined && { description: body.description }),
      ...(body.priority !== undefined && { priority: oneOf(PRIORITIES, body.priority, "priority") }),
      ...(status !== undefined && { status }),
      ...(status === "ACTIVE" && { archivedAt: null }),
      ...(startDate && { startDate }),
      ...(endDate !== undefined && { endDate }),
      ...(body.repeatType !== undefined && { repeatType: oneOf(REPEAT_TYPES, body.repeatType, "repeat type") }),
      ...(body.repeatInterval !== undefined && { repeatInterval: body.repeatInterval }),
      ...(body.repeatDays !== undefined && { repeatDays: cleanDays(body.repeatDays) }),
      ...(body.repeatMonthBy !== undefined && { repeatMonthBy: body.repeatMonthBy }),
      ...(body.repeatFrom !== undefined && { repeatFrom: oneOf(REPEAT_FROM, body.repeatFrom, "repeat from") }),
      ...(important !== undefined && { important }),
      ...(rank !== undefined && { rank }),
      ...(newProjectIds && {
        projects: {
          deleteMany: { projectId: { notIn: newProjectIds.length > 0 ? newProjectIds : [""] } },
          connectOrCreate: newProjectIds.map((projectId) => ({
            where: { routineId_projectId: { routineId: id, projectId } },
            create: { projectId },
          })),
        },
      }),
    },
    include: { projects: { include: { project: { select: { id: true, name: true } } } } },
  })

  if (important !== undefined || rank !== undefined) {
    await prisma.task.updateMany({
      where: { workspaceId, routineId: id, status: "NOT_DONE", archivedAt: null },
      data: { ...(important !== undefined && { starredOn: important ? todayDateOnly() : null }), ...(rank !== undefined && { rank }) },
    })
  }

  // The routine's projects follow through to its pending tasks; done tasks
  // keep the projects they were done under.
  if (newProjectIds) {
    const oldProjectIds = existing.projects.map((p) => p.projectId)
    const removed = oldProjectIds.filter((pid) => !newProjectIds.includes(pid))
    const added = newProjectIds.filter((pid) => !oldProjectIds.includes(pid))
    if (removed.length > 0 || added.length > 0) {
      const pending = await prisma.task.findMany({
        where: { workspaceId, routineId: id, status: "NOT_DONE", archivedAt: null },
        select: { id: true },
      })
      const taskIds = pending.map((t) => t.id)
      if (taskIds.length > 0) {
        if (removed.length > 0) {
          await prisma.taskProject.deleteMany({
            where: { taskId: { in: taskIds }, projectId: { in: removed }, task: { workspaceId } },
          })
        }
        if (added.length > 0) {
          await prisma.taskProject.createMany({
            data: taskIds.flatMap((taskId) => added.map((projectId) => ({ taskId, projectId }))),
            skipDuplicates: true,
          })
        }
      }
    }
  }

  // Re-generate future tasks when the recurrence changed or the routine was re-activated
  const recurrenceChanged =
    body.repeatType !== undefined ||
    body.repeatInterval !== undefined ||
    body.repeatDays !== undefined ||
    body.repeatMonthBy !== undefined ||
    (body.repeatFrom !== undefined && body.repeatFrom !== existing.repeatFrom) ||
    body.startDate !== undefined
  const reactivated = status === "ACTIVE" && existing.status === "PAUSED"
  if ((recurrenceChanged || reactivated) && routine.status === "ACTIVE") {
    // Archive (never delete) future pending tasks, then re-generate
    const { archivedAt } = await archiveFutureRoutineTasks(workspaceId, id)
    generateSoon(id, { ignoreArchivedSince: archivedAt })
  }

  if (status === "PAUSED" && existing.status !== "PAUSED") {
    await logJournalEntry(workspaceId, "PAUSED", "ROUTINE", id, { title: routine.title })
  } else if (reactivated) {
    await logJournalEntry(workspaceId, "ACTIVATED", "ROUTINE", id, { title: routine.title })
  } else {
    await logJournalEntry(workspaceId, "EDITED", "ROUTINE", id, { title: routine.title })
  }
  return routine
}

export async function archiveRoutine(workspaceId: string, id: string, opts: { archiveTasks?: boolean } = {}) {
  const existing = await prisma.routine.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()
  const now = new Date()
  if (opts.archiveTasks) {
    await prisma.task.updateMany({
      where: { workspaceId, routineId: id, status: "NOT_DONE", archivedAt: null },
      data: { archivedAt: now },
    })
  }
  const routine = await prisma.routine.update({ where: { id }, data: { archivedAt: now, status: "ARCHIVED" } })
  await logJournalEntry(workspaceId, "ARCHIVED", "ROUTINE", id, { title: existing.title })
  return routine
}

// ─── RTN-02: a routine task moved past its next occurrence ─────────────

/**
 * "Skip the next one": the moved task absorbs the occurrences already made
 * between its own and its new day (they are archived and counted on it; it
 * takes the latest one's deadline). Later ones are absorbed by the generator.
 */
export async function skipRoutineOccurrences(workspaceId: string, task: { id: string; routineId: string | null; dueDate: Date | null; scheduledDate: Date | null; skippedCount: number }, to: Date) {
  if (!task.routineId) return
  const from = task.dueDate ?? task.scheduledDate
  const others = await prisma.task.findMany({
    where: { workspaceId, routineId: task.routineId, status: "NOT_DONE", archivedAt: null, id: { not: task.id } },
    select: { id: true, dueDate: true, scheduledDate: true, skippedCount: true },
  })
  const absorbed = others.filter((t) => {
    const occ = t.dueDate ?? t.scheduledDate
    return occ && (!from || occ > from) && occ <= to
  })
  if (!absorbed.length) return
  const lastDue = new Date(Math.max(...absorbed.map((t) => (t.dueDate ?? t.scheduledDate)!.getTime())))
  await prisma.$transaction([
    prisma.task.updateMany({ where: { id: { in: absorbed.map((t) => t.id) } }, data: { archivedAt: new Date() } }),
    prisma.task.update({
      where: { id: task.id },
      data: { dueDate: lastDue, skippedCount: task.skippedCount + absorbed.reduce((n, t) => n + 1 + t.skippedCount, 0) },
    }),
  ])
  for (const t of absorbed) {
    await logJournalEntry(workspaceId, "ARCHIVED", "TASK", t.id, { reason: "routine-skipped", into: task.id }).catch(() => {})
  }
}

/**
 * "Shift the routine": the routine restarts from the new day (monthly: that
 * day of the month; weekly with one weekday: that weekday; daily: from then).
 * The moved task becomes that occurrence; the coming ones are made again.
 */
export async function shiftRoutineTo(workspaceId: string, task: { id: string; routineId: string | null }, to: Date) {
  if (!task.routineId) return
  const routine = await prisma.routine.findFirst({ where: { id: task.routineId, workspaceId } })
  if (!routine) return
  if (routine.repeatType === "WEEKLY" && (routine.repeatDays?.length ?? 0) > 1) {
    throw invalid("This routine repeats on several weekdays: it can't be shifted to one day")
  }
  await prisma.routine.update({
    where: { id: routine.id },
    data: { startDate: to, ...(routine.repeatType === "WEEKLY" && { repeatDays: [to.getUTCDay()] }) },
  })
  await prisma.task.update({ where: { id: task.id }, data: { dueDate: to } })
  const { archivedAt } = await archiveFutureRoutineTasks(workspaceId, routine.id, new Date(), { exceptTaskId: task.id })
  generateSoon(routine.id, { ignoreArchivedSince: archivedAt })
  await logJournalEntry(workspaceId, "EDITED", "ROUTINE", routine.id, { title: routine.title, action: "shifted", startDate: to.toISOString().slice(0, 10) })
}
