/**
 * The project page's data (PRJ-01, PRJ-02, PRJ-04).
 *
 * PRJ-04 (slowness): the page used to wait for one response holding every
 * task and every note of the project and of all its sub-projects, loaded as
 * nested includes and merged in memory. Now the consolidated lists come from
 * flat queries over the project's ids (run in parallel), the notes come one
 * page at a time (the latest 20, "show more" loads the next page) and the
 * people who only appear in notes are counted in the database.
 */

import { prisma } from "@/lib/prisma"
import { notFound } from "./errors"
import { effectiveSensitivity } from "./sensitivity"
import { taskInclude } from "./tasks"

export const PROJECT_NOTES_PAGE = 20
/** Done tasks older than this stay out unless `allDone` (the "Done" / "All" filter). */
export const PROJECT_DONE_WINDOW_DAYS = 30

const personLite = { id: true, name: true, threeLetterCode: true, avatarUrl: true, avatarSource: true, email: true, company: true, title: true } as const

const noteSelect = {
  id: true, title: true, isDraft: true, date: true, time: true, createdVia: true,
  people: { select: { personId: true, person: { select: { id: true, name: true, threeLetterCode: true, avatarUrl: true } } } },
} as const

// The grid counts nothing per task here: no postponement rows.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { postponements: _p, ...projectTaskInclude } = taskInclude

/** The project and its active sub-projects' ids (the consolidated view). */
async function projectScope(workspaceId: string, id: string) {
  const project = await prisma.project.findFirst({
    where: { id, workspaceId },
    include: {
      parent: { select: { id: true, name: true, slug: true, sensitivity: true } },
      children: {
        where: { archivedAt: null },
        select: { id: true, name: true, slug: true, isFavorite: true, _count: { select: { tasks: true, notes: true, people: true } } },
        orderBy: { name: "asc" },
      },
    },
  })
  if (!project) throw notFound()
  return { project, ids: [project.id, ...project.children.map((c) => c.id)] }
}

function notesWhere(workspaceId: string, ids: string[]) {
  return { workspaceId, archivedAt: null, source: { not: "agent" }, projects: { some: { projectId: { in: ids } } } }
}

/** One page of the project's notes (and its sub-projects'): drafts first, then the most recent. */
export async function projectNotesPage(workspaceId: string, id: string, offset = 0, limit = PROJECT_NOTES_PAGE) {
  const { ids } = await projectScope(workspaceId, id)
  return notesPage(workspaceId, ids, offset, limit)
}

async function notesPage(workspaceId: string, ids: string[], offset: number, limit: number) {
  const where = notesWhere(workspaceId, ids)
  const [total, rows] = await Promise.all([
    prisma.note.count({ where }),
    prisma.note.findMany({
      where,
      select: noteSelect,
      orderBy: [{ isDraft: "desc" }, { date: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      skip: Math.max(0, Math.floor(offset)),
      take: Math.min(Math.max(1, Math.floor(limit)), 100),
    }),
  ])
  return { total, notes: rows.map((note) => ({ noteId: note.id, note })) }
}

export async function getProjectDetail(workspaceId: string, id: string, { allDone = false }: { allDone?: boolean } = {}) {
  const { project, ids } = await projectScope(workspaceId, id)
  const doneSince = new Date(Date.now() - PROJECT_DONE_WINDOW_DAYS * 24 * 60 * 60 * 1000)

  const [tasks, notes, members, notePeople, routines, resources] = await Promise.all([
    prisma.task.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        projects: { some: { projectId: { in: ids } } },
        ...(!allDone && {
          OR: [
            { status: "NOT_DONE" as const },
            { status: "DONE" as const, completedAt: { gte: doneSince } },
            { status: "DONE" as const, completedAt: null, updatedAt: { gte: doneSince } },
          ],
        }),
      },
      include: projectTaskInclude,
      orderBy: { createdAt: "desc" },
    }),
    notesPage(workspaceId, ids, 0, PROJECT_NOTES_PAGE),
    // PRJ-01: the editable members of this project, with their role (UNI-03).
    prisma.projectPerson.findMany({
      where: { projectId: id, project: { workspaceId }, person: { archivedAt: null } },
      select: { personId: true, role: true, person: { select: personLite } },
      orderBy: { person: { name: "asc" } },
    }),
    // "Also in this project's notes": everyone in its notes, with how many.
    prisma.notePerson.groupBy({
      by: ["personId"],
      where: { note: notesWhere(workspaceId, ids), person: { archivedAt: null, workspaceId } },
      _count: { _all: true },
    }),
    prisma.routineProject.findMany({
      where: { projectId: id, routine: { archivedAt: null, workspaceId } },
      include: { routine: true },
      orderBy: { routine: { createdAt: "desc" } },
    }),
    prisma.projectResource.findMany({
      where: { workspaceId, projectId: id, archivedAt: null },
      select: { id: true, type: true, label: true, url: true, value: true, externalId: true, position: true, createdVia: true },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    }),
  ])

  const memberIds = new Set(members.map((m) => m.personId))
  const counts = new Map(notePeople.filter((r) => !memberIds.has(r.personId)).map((r) => [r.personId, r._count._all]))
  const people = counts.size
    ? await prisma.person.findMany({ where: { workspaceId, id: { in: [...counts.keys()] } }, select: personLite })
    : []
  const notePeopleRows = people
    .map((person) => ({ person, noteCount: counts.get(person.id) ?? 0 }))
    .sort((a, b) => b.noteCount - a.noteCount || a.person.name.localeCompare(b.person.name))

  return {
    ...project,
    // UNI-06: its own level, or the parent's when its own is NORMAL
    effectiveSensitivity: effectiveSensitivity(project),
    tasks: tasks.map((task) => ({ taskId: task.id, task })),
    notes: notes.notes,
    notesTotal: notes.total,
    members,
    // Kept for older clients: the members as the people list.
    people: members.map((m) => ({ personId: m.personId, person: m.person })),
    notePeople: notePeopleRows,
    routines: routines.map((rp) => rp.routine),
    resources,
  }
}
