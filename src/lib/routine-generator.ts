import type { Prisma } from "@/generated/prisma/client"
import { prisma } from "./prisma"
import { logJournalEntry } from "./journal"
import { dayInTimeZone, toDateOnly } from "@/server/services/dates"
import { addRepeatInterval, matchesRepeatType } from "./routine-rules"

const DAY_MS = 86_400_000
const WINDOW_DAYS = 14

/**
 * The workspace's calendar day as a stored all-day date (midnight UTC).
 * Never the server's local midnight: the server's zone must not decide
 * which day a routine task lands on.
 */
async function workspaceDay(db: Prisma.TransactionClient, workspaceId: string, now: Date): Promise<Date> {
  let timeZone: string | null = null
  try {
    const row = await db.notificationSettings.findUnique({ where: { workspaceId }, select: { timeZone: true } })
    timeZone = row?.timeZone ?? null
  } catch {
    // No settings: the default zone.
  }
  return toDateOnly(dayInTimeZone(timeZone, now))!
}

/**
 * Generate routine tasks for the next 14 days.
 *
 * Race-condition safe: wraps the check+create in a single transaction protected
 * by a PostgreSQL advisory lock keyed to the routineId. This serializes
 * concurrent calls (e.g. cron + user-triggered generate-all) so the dedup
 * check and the inserts are always atomic per routine.
 *
 * Idempotent: never creates duplicates. Tasks get both scheduledDate and
 * dueDate so they appear correctly in kanban views. All dates are all-day
 * dates (midnight UTC, see src/server/services/dates.ts) computed with UTC
 * getters, starting from the workspace's day.
 */
export async function generateRoutineTasks(
  routineId: string,
  opts: { ignoreArchivedSince?: Date; now?: Date } = {},
): Promise<string[]> {
  const result = await prisma.$transaction(async (tx) => {
    // Acquire an exclusive advisory lock for this routine for the duration of
    // the transaction. If another call is already generating tasks for the same
    // routine, this will wait until it finishes — guaranteeing the check+insert
    // below is never executed concurrently for the same routineId.
    // Namespace prefix 42 prevents conflicts with other advisory lock usages.
    // $executeRaw, not $queryRaw: the lock function returns void and Prisma 7
    // cannot deserialize a void column, which aborted the whole transaction.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(42, hashtext(${routineId}))`

    const routine = await tx.routine.findUnique({ where: { id: routineId }, include: { projects: { select: { projectId: true } } } })
    if (!routine || routine.status !== "ACTIVE") return null

    const today = await workspaceDay(tx, routine.workspaceId, opts.now ?? new Date())
    const startDate = toDateOnly(routine.startDate)!
    const endDate = routine.endDate ? toDateOnly(routine.endDate) : null

    // RTN-02: never two open tasks of the same routine once their day has come.
    const merged = await mergeLateTasks(tx, routine.id, routine.workspaceId, today)

    // RTN-02 "after I finish": one task at a time, the next one counted from
    // the day the last was done.
    if (routine.repeatFrom === "COMPLETION") {
      const open = await tx.task.count({ where: { routineId: routine.id, status: "NOT_DONE", archivedAt: null } })
      if (open > 0) return merged.length ? { workspaceId: routine.workspaceId, title: routine.title, ids: [], days: [], merged } : null
      const last = await tx.task.findFirst({
        where: { routineId: routine.id, status: "DONE", completedAt: { not: null } },
        orderBy: { completedAt: "desc" },
        select: { completedAt: true },
      })
      const base = last?.completedAt ? await workspaceDay(tx, routine.workspaceId, last.completedAt) : null
      let next = base ? addRepeatInterval(base, routine.repeatType, routine.repeatInterval) : startDate
      if (next < today) next = today
      if (endDate && next > endDate) return null
      const task = await tx.task.create({
        data: {
          createdVia: "SYSTEM", workspaceId: routine.workspaceId, title: routine.title, description: routine.description,
          priority: routine.priority, rank: routine.rank, ...(routine.important && { starredOn: next }), scheduledDate: next, dueDate: next, routineId: routine.id,
          ...(routine.projects.length > 0 && { projects: { create: routine.projects.map((rp) => ({ projectId: rp.projectId })) } }),
        },
        select: { id: true },
      })
      return { workspaceId: routine.workspaceId, title: routine.title, ids: [task.id], days: [next.toISOString().slice(0, 10)], merged }
    }

    // Compute which dates need tasks
    const targetDates: Date[] = []
    for (let i = 0; i < WINDOW_DAYS; i++) {
      const date = new Date(today.getTime() + i * DAY_MS)
      if (date < startDate) continue
      if (endDate && date > endDate) continue
      if (!matchesRepeatType(date, routine.repeatType, startDate, routine.repeatDays, routine.repeatInterval, routine.repeatMonthBy)) continue
      targetDates.push(date)
    }

    if (targetDates.length === 0) return merged.length ? { workspaceId: routine.workspaceId, title: routine.title, ids: [], days: [], merged } : null

    // Fetch all existing tasks for this routine in the 14-day window
    const windowEnd = new Date(today.getTime() + WINDOW_DAYS * DAY_MS)

    const existingTasks = await tx.task.findMany({
      where: {
        routineId: routine.id,
        workspaceId: routine.workspaceId,
        scheduledDate: { gte: today, lt: windowEnd },
        // Tasks archived by archiveFutureRoutineTasks() for this regeneration
        // must not block their date. Tasks the user archived earlier still do.
        ...(opts.ignoreArchivedSince && {
          OR: [{ archivedAt: null }, { archivedAt: { lt: opts.ignoreArchivedSince } }],
        }),
      },
      select: { scheduledDate: true },
    })

    // Build set of dates that already have tasks (as YYYY-MM-DD strings)
    const existingDates = new Set(
      existingTasks
        .filter((t) => t.scheduledDate)
        .map((t) => t.scheduledDate!.toISOString().slice(0, 10))
    )

    // RTN-02: an open task postponed to this occurrence's day or later
    // already covers it: it absorbs the occurrence (its deadline moves on and
    // it counts one more skipped) instead of a second task appearing.
    const open = await tx.task.findMany({
      where: { routineId: routine.id, workspaceId: routine.workspaceId, status: "NOT_DONE", archivedAt: null, scheduledDate: { not: null } },
      select: { id: true, dueDate: true, scheduledDate: true, skippedCount: true },
    })
    const covered = (d: Date) => {
      for (const t of open) {
        const occ = t.dueDate ?? t.scheduledDate!
        if (occ <= d && t.scheduledDate! >= d && t.scheduledDate!.getTime() !== d.getTime()) return t
      }
      return null
    }

    // Filter to only dates that need creation
    const datesToCreate: Date[] = []
    for (const d of targetDates) {
      if (existingDates.has(d.toISOString().slice(0, 10))) continue
      const t = covered(d)
      if (!t) { datesToCreate.push(d); continue }
      const occ = t.dueDate ?? t.scheduledDate!
      if (occ < d) {
        t.dueDate = d
        t.skippedCount += 1
        await tx.task.update({ where: { id: t.id }, data: { dueDate: d, skippedCount: t.skippedCount } })
      }
    }

    if (datesToCreate.length === 0) return merged.length ? { workspaceId: routine.workspaceId, title: routine.title, ids: [], days: [], merged } : null

    // Batch create all missing tasks within the same transaction
    const created = await Promise.all(
      datesToCreate.map((date) =>
        tx.task.create({
          data: {
            createdVia: "SYSTEM",
            workspaceId: routine.workspaceId,
            title: routine.title,
            description: routine.description,
            priority: routine.priority,
            rank: routine.rank,
            ...(routine.important && { starredOn: date }),
            scheduledDate: date,
            dueDate: date,
            routineId: routine.id,
            ...(routine.projects.length > 0 && {
              projects: { create: routine.projects.map((rp) => ({ projectId: rp.projectId })) },
            }),
          },
          select: { id: true },
        })
      )
    )

    return {
      workspaceId: routine.workspaceId,
      title: routine.title,
      ids: created.map((t) => t.id),
      days: datesToCreate.map((d) => d.toISOString().slice(0, 10)),
      merged,
    }
  }, { timeout: 15000 })

  if (!result) return []
  for (const m of result.merged) {
    await logJournalEntry(result.workspaceId, "ARCHIVED", "TASK", m.archivedId, {
      title: result.title, reason: "routine-merged", into: m.keptId,
    }).catch(() => {})
  }
  if (!result.ids.length) return []
  // One journal entry per generation run (not one per task: the first run
  // creates 14). Outside the transaction: a journal failure never undoes it.
  await logJournalEntry(result.workspaceId, "EDITED", "ROUTINE", routineId, {
    title: result.title, action: "generated_tasks", count: result.ids.length, taskIds: result.ids, days: result.days,
  }).catch(() => {})
  return result.ids
}

/**
 * Soft-delete the future, still-pending tasks of a routine before its tasks are
 * regenerated (e.g. after a recurrence change). Never hard-deletes: TimeEntry
 * and TaskPostponement rows hang off the task with onDelete: Cascade, so a
 * deleteMany here would wipe them. Scoped by workspaceId. "Future" starts at
 * the workspace's day (midnight UTC of it), whatever the server's zone.
 *
 * Returns the archive timestamp so the caller can pass it to
 * generateRoutineTasks({ ignoreArchivedSince }) and get those dates refilled.
 */
export async function archiveFutureRoutineTasks(
  workspaceId: string,
  routineId: string,
  now: Date = new Date(),
  opts: { exceptTaskId?: string } = {},
): Promise<{ count: number; archivedAt: Date }> {
  const today = await workspaceDay(prisma, workspaceId, now)
  const { count } = await prisma.task.updateMany({
    where: {
      workspaceId,
      routineId,
      status: "NOT_DONE",
      archivedAt: null,
      scheduledDate: { gte: today },
      ...(opts.exceptTaskId && { id: { not: opts.exceptTaskId } }),
    },
    data: { archivedAt: now },
  })
  return { count, archivedAt: now }
}

/**
 * RTN-02: of the open tasks of a routine whose occurrence day has come (their
 * deadline, or else their day, is today or earlier), only the oldest stays.
 * It takes the newest occurrence's deadline and the later of their days (a
 * day the user postponed it to is kept), and counts the ones it absorbed;
 * those are archived, never deleted, so their history stays.
 */
export async function mergeLateTasks(
  db: Prisma.TransactionClient,
  routineId: string,
  workspaceId: string,
  today: Date,
): Promise<{ keptId: string; archivedId: string }[]> {
  const open = await db.task.findMany({
    where: { routineId, workspaceId, status: "NOT_DONE", archivedAt: null },
    select: { id: true, dueDate: true, scheduledDate: true, skippedCount: true },
  })
  const occurrence = (t: (typeof open)[number]) => t.dueDate ?? t.scheduledDate
  const due = open
    .filter((t) => { const d = occurrence(t); return !!d && d <= today })
    .sort((a, b) => occurrence(a)!.getTime() - occurrence(b)!.getTime())
  if (due.length < 2) return []
  const [keep, ...rest] = due
  const lastDue = occurrence(due[due.length - 1])!
  const days = due.map((t) => t.scheduledDate).filter((d): d is Date => !!d)
  const latestDay = days.length ? new Date(Math.max(...days.map((d) => d.getTime()))) : lastDue
  const now = new Date()
  await db.task.updateMany({ where: { id: { in: rest.map((t) => t.id) } }, data: { archivedAt: now } })
  await db.task.update({
    where: { id: keep.id },
    data: {
      dueDate: lastDue,
      scheduledDate: latestDay,
      skippedCount: keep.skippedCount + rest.reduce((n, t) => n + 1 + t.skippedCount, 0),
    },
  })
  return rest.map((t) => ({ keptId: keep.id, archivedId: t.id }))
}
