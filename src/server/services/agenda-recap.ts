/**
 * NOT-30 — "From the last meeting": above an agenda, one paragraph about the
 * previous meeting with the same people or, failing that, in the same project,
 * plus the tasks from it still open. The paragraph is stored on the past note
 * and redone only when that note changes. Restricted notes never go to the
 * model, so they get no recap.
 */

import { prisma } from "@/lib/prisma"
import { recapMeeting } from "@/lib/agenda-recap-ai"
import { noteMarkdown } from "@/lib/note-body"
import { dateOnlyString, toDateOnly } from "./dates"
import { notFound } from "./errors"
import { isRestrictedNote } from "./sensitivity"
import { workspaceToday } from "./workspace-day"

const MIN_TEXT = 40

export interface AgendaRecap {
  noteId: string
  title: string
  date: string | null
  text: string
  openTasks: { id: string; title: string }[]
}

const sensitivitySelect = { select: { project: { select: { sensitivity: true, parent: { select: { sensitivity: true } } } } } }

export async function getAgendaRecap(workspaceId: string, noteId: string): Promise<AgendaRecap | null> {
  const agenda = await prisma.note.findFirst({
    where: { id: noteId, workspaceId, archivedAt: null },
    select: {
      isDraft: true, date: true,
      people: { select: { personId: true } },
      projects: { select: { projectId: true, ...sensitivitySelect.select } },
    },
  })
  if (!agenda) throw notFound("Note not found")
  if (!agenda.isDraft || isRestrictedNote(agenda)) return null

  const before = agenda.date ?? toDateOnly(await workspaceToday(workspaceId))!
  const personIds = agenda.people.map((p) => p.personId)
  const projectIds = agenda.projects.map((p) => p.projectId)
  const candidate = {
    workspaceId, archivedAt: null, isDraft: false, source: { in: ["human", "voice"] },
    id: { not: noteId }, date: { lte: before },
  }
  const select = {
    id: true, title: true, date: true, body: true, bodyMd: true, updatedAt: true, recapText: true, recapAt: true,
    projects: sensitivitySelect,
    meetingRecords: { select: { summary: true, details: true } },
  }
  const order = [{ date: "desc" as const }, { updatedAt: "desc" as const }]

  // The same people first: a meeting with them says more than one in the project.
  const previous =
    (personIds.length
      ? await prisma.note.findFirst({ where: { ...candidate, people: { some: { personId: { in: personIds } } } }, select, orderBy: order })
      : null) ??
    (projectIds.length
      ? await prisma.note.findFirst({ where: { ...candidate, projects: { some: { projectId: { in: projectIds } } } }, select, orderBy: order })
      : null)
  if (!previous || isRestrictedNote(previous)) return null

  let text = previous.recapAt && previous.recapAt >= previous.updatedAt ? previous.recapText : null
  if (!text) {
    const source = [
      noteMarkdown(previous),
      ...previous.meetingRecords.flatMap((r) => [r.summary, r.details]),
    ].filter(Boolean).join("\n\n").trim()
    if (source.length < MIN_TEXT) return null
    text = await recapMeeting({ workspaceId, title: previous.title, text: source })
    if (!text) return null
    // updatedAt is kept: writing the recap is not an edit of the note.
    await prisma.note.update({ where: { id: previous.id }, data: { recapText: text, recapAt: previous.updatedAt, updatedAt: previous.updatedAt } })
  }

  const openTasks = await prisma.task.findMany({
    where: {
      workspaceId, archivedAt: null, status: "NOT_DONE",
      OR: [{ noteId: previous.id }, { agreedInNoteId: previous.id }],
    },
    select: { id: true, title: true },
    orderBy: { createdAt: "asc" },
    take: 10,
  })
  return { noteId: previous.id, title: previous.title, date: dateOnlyString(previous.date), text, openTasks }
}
