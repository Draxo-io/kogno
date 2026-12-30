/**
 * TDY-02 on the server: the tasks of today's focus rows, and "Not today"
 * (the focus and the tasks that can wait go to the project's next day).
 */

import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { addDaysTo } from "@/lib/follow-ups"
import { focusRows, nextFocusDay, type FocusRowTasks } from "@/lib/focus-tasks"
import { dateOnlyString, toDateOnly } from "./dates"
import { invalid, notFound } from "./errors"
import { postpone } from "./tasks"
import { hiddenTrackSteps } from "./tracks"
import { workspaceToday } from "./workspace-day"

const MAX_QUOTA = 8 * 60
/** Weeks run Monday to Sunday. */
const weekEndOf = (day: string) => addDaysTo(day, (7 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7)

/** Block id → its tasks and how many are overdue. The same tasks the Today list would show. */
export async function focusRowTasks(workspaceId: string, blocks: { id: string; projectId: string; kind: string }[], day: string): Promise<Record<string, FocusRowTasks>> {
  const ids = blocks.filter((b) => b.kind === "FOCUS").map((b) => b.projectId)
  if (!ids.length) return focusRows([], blocks, [], day, weekEndOf(day))
  const date = toDateOnly(day)!
  const [hidden, later] = await Promise.all([
    hiddenTrackSteps(workspaceId),
    prisma.focusBlock.findMany({ where: { workspaceId, kind: "FOCUS", day: { gt: date }, plannedMinutes: { gt: 0 } }, select: { projectId: true, day: true }, orderBy: { day: "asc" } }),
  ])
  const tasks = await prisma.task.findMany({
    where: {
      workspaceId, archivedAt: null, status: "NOT_DONE", assigneePersonId: null, source: "human",
      ...(hidden.length && { id: { notIn: hidden } }),
      NOT: { routine: { archivedAt: { not: null } } },
      projects: { some: { OR: [{ projectId: { in: ids } }, { project: { parentId: { in: ids } } }] } },
      OR: [{ scheduledDate: { lte: date } }, { dueDate: { not: null } }],
    },
    select: {
      id: true, title: true, status: true, dueDate: true, scheduledDate: true, starredOn: true, routineId: true, rank: true, createdAt: true,
      track: { select: { status: true } },
      projects: { select: { projectId: true, project: { select: { name: true, parentId: true } } } },
    },
  })
  return focusRows(tasks, blocks, later.map((l) => ({ projectId: l.projectId, day: dateOnlyString(l.day)! })), day, weekEndOf(day))
}

/** What "Undo" needs to put a "Not today" back. */
export interface NotTodayUndo {
  projectId: string
  from: string
  to: string
  minutes: number
  /** Minutes added to a focus already planned on `to`; null when the focus itself moved there. */
  added: number | null
  at: string
  tasks: { id: string; scheduledDate: string | null; dueDate: string | null; skippedCount: number }[]
}

export async function notToday(workspaceId: string, id: string) {
  const b = await prisma.focusBlock.findFirst({ where: { id, workspaceId }, include: { project: { select: { name: true, focusMode: true } } } })
  if (!b) throw notFound("Block not found")
  if (b.kind !== "FOCUS") throw invalid("Only a focus can move to another day")
  if (b.workedSeconds > 0 || b.runningSince || b.status !== "PLANNED") throw invalid("This focus already has time on it")
  const day = dateOnlyString(b.day)!
  const rows = await prisma.focusBlock.findMany({ where: { workspaceId, day: b.day }, select: { id: true, projectId: true, kind: true }, orderBy: [{ startTime: "asc" }, { createdAt: "asc" }] })
  const row = (await focusRowTasks(workspaceId, rows, day))[id]
  const later = await prisma.focusBlock.findMany({
    where: { workspaceId, kind: "FOCUS", status: { not: "DONE" }, plannedMinutes: { gt: 0 }, day: { gt: b.day, lte: toDateOnly(addDaysTo(day, 7))! } },
    select: { id: true, projectId: true, day: true, plannedMinutes: true }, orderBy: { day: "asc" },
  })
  const same = later.find((l) => l.projectId === b.projectId)
  const to = same ? dateOnlyString(same.day)! : nextFocusDay(day, later.map((l) => dateOnlyString(l.day)!))
  const waiting = row.tasks.filter((t) => !t.urgent).map((t) => t.id)

  // Undo restores the days as they are now, other occurrences of a moved routine included.
  const moved = waiting.length ? await prisma.task.findMany({ where: { id: { in: waiting }, workspaceId }, select: { id: true, routineId: true } }) : []
  const routines = [...new Set(moved.flatMap((t) => (t.routineId ? [t.routineId] : [])))]
  const before = waiting.length ? await prisma.task.findMany({
    where: { workspaceId, archivedAt: null, status: "NOT_DONE", OR: [{ id: { in: waiting } }, { routineId: { in: routines } }] },
    select: { id: true, scheduledDate: true, dueDate: true, skippedCount: true },
  }) : []
  const at = new Date().toISOString()

  // Reserved time leaves no debt: the next focus keeps its length. Hours to meet are made up there.
  const added = same ? (b.project.focusMode === "RESERVED" ? 0 : Math.max(0, Math.min(b.plannedMinutes, MAX_QUOTA - same.plannedMinutes))) : null
  if (same) {
    await prisma.$transaction([
      prisma.focusBlock.delete({ where: { id } }),
      prisma.focusBlock.update({ where: { id: same.id }, data: { plannedMinutes: same.plannedMinutes + (added ?? 0) } }),
    ])
  } else {
    await prisma.focusBlock.update({ where: { id }, data: { day: toDateOnly(to)! } })
  }
  for (const t of waiting) await postpone(workspaceId, t, to)
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", b.projectId, { title: b.project.name, action: "focus_not_today", day, to, tasks: waiting.length })
  const undo: NotTodayUndo = {
    projectId: b.projectId, from: day, to, minutes: b.plannedMinutes, added, at,
    tasks: before.map((t) => ({ id: t.id, scheduledDate: dateOnlyString(t.scheduledDate), dueDate: dateOnlyString(t.dueDate), skippedCount: t.skippedCount })),
  }
  return { to, moved: waiting.length, urgent: row.tasks.filter((t) => t.urgent).length, undo }
}

export async function undoNotToday(workspaceId: string, u: Partial<NotTodayUndo> | null | undefined) {
  const from = toDateOnly(u?.from ?? null)
  const to = toDateOnly(u?.to ?? null)
  const at = new Date(String(u?.at))
  const minutes = Number(u?.minutes)
  if (!u?.projectId || !from || !to || Number.isNaN(at.getTime()) || !(minutes >= 0 && minutes <= MAX_QUOTA)) throw invalid("Nothing to undo")
  const today = toDateOnly(await workspaceToday(workspaceId))!
  if (from < today) throw invalid("That day is over")
  const project = await prisma.project.findFirst({ where: { id: u.projectId, workspaceId }, select: { id: true, name: true } })
  if (!project) throw notFound()
  if (await prisma.focusBlock.count({ where: { workspaceId, projectId: project.id, day: from, kind: "FOCUS" } })) throw invalid("This focus is back on that day already")
  const target = await prisma.focusBlock.findFirst({ where: { workspaceId, projectId: project.id, day: to, kind: "FOCUS" }, orderBy: { createdAt: "asc" } })
  if (u.added === null && target) {
    await prisma.focusBlock.update({ where: { id: target.id }, data: { day: from } })
  } else {
    const added = Math.max(0, Math.min(Number(u.added) || 0, MAX_QUOTA))
    if (target && added) await prisma.focusBlock.update({ where: { id: target.id }, data: { plannedMinutes: Math.max(1, target.plannedMinutes - added) } })
    await prisma.focusBlock.create({ data: { workspaceId, projectId: project.id, day: from, plannedMinutes: minutes } })
  }
  const tasks = Array.isArray(u.tasks) ? u.tasks.slice(0, 500) : []
  for (const t of tasks) {
    if (typeof t?.id !== "string") continue
    await prisma.task.updateMany({
      where: { id: t.id, workspaceId },
      data: { scheduledDate: toDateOnly(t.scheduledDate), dueDate: toDateOnly(t.dueDate), skippedCount: Math.max(0, Math.round(Number(t.skippedCount)) || 0), archivedAt: null },
    })
  }
  await prisma.taskPostponement.deleteMany({ where: { workspaceId, taskId: { in: tasks.map((t) => String(t.id)) }, kind: "POSTPONED", toDate: to, postponedAt: { gte: at } } })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", project.id, { title: project.name, action: "focus_not_today_undone", day: u.from })
  return { day: u.from }
}
