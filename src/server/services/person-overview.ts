/**
 * The person page, "I'm about to talk to them" (PPL-02): in one request,
 * what I owe the person, what I'm waiting on from them (follow-ups, spec
 * 2.1b), the recently done ones (collapsed in the UI), the latest meetings
 * with a one-line summary (Gemini's, when there is one), the next meeting and
 * the projects in common. Every query is scoped to the workspace.
 */

import { prisma } from "@/lib/prisma"
import { noteMarkdown } from "@/lib/note-body"
import { notFound } from "./errors"
import { taskInclude, withCounters } from "./tasks"

export const OVERVIEW_MEETINGS = 3
export const OVERVIEW_DONE_DAYS = 90
const DONE_MAX = 50

/** One line out of a summary or a note body: the first real sentence, ≤ 140 chars. */
export function summaryLine(text: string | null | undefined, max = 140): string | null {
  if (!text) return null
  const line = text
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*|^[-*•]\s+|^\d+\.\s+|\*\*|__|==|\+\+/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim())
    .find((l) => l.length > 2 && !/^(summary|resumo|notes|notas|attendees|participants)\s*:?\s*$/i.test(l))
  if (!line) return null
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line
}

function startOfTodayUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

export async function getPersonOverview(workspaceId: string, personId: string, now = new Date()) {
  const person = await prisma.person.findFirst({ where: { id: personId, workspaceId }, select: { id: true } })
  if (!person) throw notFound()

  const doneSince = new Date(now.getTime() - OVERVIEW_DONE_DAYS * 24 * 60 * 60 * 1000)
  const today = startOfTodayUtc(now)
  const live = { workspaceId, archivedAt: null, source: "human", NOT: { routine: { archivedAt: { not: null } } } }
  // Mine: linked to the person directly, or agreed in a note with them.
  const mine = { assigneePersonId: null, OR: [{ people: { some: { personId } } }, { note: { people: { some: { personId } } } }] }
  const theirs = { assigneePersonId: personId }
  const meetingNotes = { workspaceId, archivedAt: null, source: { not: "agent" }, needsReview: false, people: { some: { personId } } }

  const [iOwe, waitingOn, done, recent, meetingCount, firstMeeting, lastMeeting, nextMeeting, projects] = await Promise.all([
    prisma.task.findMany({ where: { ...live, ...mine, status: "NOT_DONE" }, include: taskInclude, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { scheduledDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] }),
    prisma.task.findMany({ where: { ...live, ...theirs, status: "NOT_DONE" }, include: taskInclude, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }] }),
    prisma.task.findMany({
      where: { ...live, status: "DONE", OR: [mine, theirs], AND: [{ OR: [{ completedAt: { gte: doneSince } }, { completedAt: null, updatedAt: { gte: doneSince } }] }] },
      include: taskInclude,
      orderBy: [{ completedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
      take: DONE_MAX,
    }),
    prisma.note.findMany({
      where: { ...meetingNotes, isDraft: false },
      select: {
        id: true, title: true, date: true, time: true, bodyMd: true, body: true, createdVia: true,
        meetingRecords: { select: { summary: true }, orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: [{ date: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      take: OVERVIEW_MEETINGS,
    }),
    prisma.note.count({ where: { ...meetingNotes, isDraft: false } }),
    prisma.note.findFirst({ where: { ...meetingNotes, isDraft: false, date: { not: null } }, select: { date: true }, orderBy: { date: "asc" } }),
    prisma.note.findFirst({ where: { ...meetingNotes, isDraft: false, date: { lte: now } }, select: { date: true }, orderBy: { date: "desc" } }),
    // The next one: an agenda (or a dated note) from today on.
    prisma.note.findFirst({ where: { ...meetingNotes, date: { gte: today } }, select: { id: true, title: true, date: true, time: true, isDraft: true }, orderBy: [{ date: "asc" }, { createdAt: "asc" }] }),
    prisma.projectPerson.findMany({
      where: { personId, project: { workspaceId, archivedAt: null } },
      select: { role: true, project: { select: { id: true, name: true, slug: true, parent: { select: { id: true, name: true } } } } },
    }),
  ])

  // Open agendas with this person (drafts), for "+ Agenda" not to duplicate one.
  const openAgendas = await prisma.note.findMany({
    where: { ...meetingNotes, isDraft: true },
    select: { id: true, title: true, date: true },
    orderBy: [{ date: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: 5,
  })

  const snoozes = waitingOn.length
    ? await prisma.taskPostponement.groupBy({
        by: ["taskId"],
        where: { workspaceId, taskId: { in: waitingOn.map((t) => t.id) }, kind: "SNOOZED" },
        _count: { _all: true },
      })
    : []
  const snoozeCount = new Map(snoozes.map((s) => [s.taskId, s._count._all]))

  return {
    iOwe: iOwe.map(withCounters),
    waitingOn: waitingOn.map((t) => ({ ...withCounters(t), snoozedCount: snoozeCount.get(t.id) ?? 0 })),
    done: done.map(withCounters),
    meetings: {
      total: meetingCount,
      since: firstMeeting?.date ?? null,
      last: lastMeeting?.date ?? null,
      next: nextMeeting,
      recent: recent.map((n) => ({
        id: n.id,
        title: n.title,
        date: n.date,
        time: n.time,
        createdVia: n.createdVia,
        summary: summaryLine(n.meetingRecords[0]?.summary) ?? summaryLine(noteMarkdown(n)),
      })),
    },
    openAgendas,
    projects: projects
      .map((pp) => ({ ...pp.project, role: pp.role }))
      .sort((a, b) => (a.parent?.name ?? a.name).localeCompare(b.parent?.name ?? b.name) || a.name.localeCompare(b.name)),
  }
}
