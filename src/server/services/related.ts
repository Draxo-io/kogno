/**
 * "Related notes" / "Related tasks" on a note: one query each for every
 * project and person of the note (they used to be one /api/notes or
 * /api/tasks request per project and per person). Lite shapes, at most 20.
 */

import { prisma } from "@/lib/prisma"
import { noteRefSelect } from "./note-list"

export const RELATED_LIMIT = 20

export interface RelatedQuery {
  projectIds: string[]
  personIds: string[]
  /** Records to leave out (the note itself, the note's own tasks). */
  excludeIds?: string[]
  /** Tasks: leave out the ones created in this note (it lists them itself). */
  excludeNoteId?: string
}

/** Splits "a,b,c" (query string) into ids, ignoring blanks. Caps the count. */
export function parseIds(raw: string | null | undefined, max = 50): string[] {
  if (!raw) return []
  return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, max)
}

/** The projects and people of a note of this workspace (null when it isn't one). */
export async function noteLinks(workspaceId: string, noteId: string): Promise<{ projectIds: string[]; personIds: string[] } | null> {
  const note = await prisma.note.findFirst({
    where: { id: noteId, workspaceId },
    select: { projects: { select: { projectId: true } }, people: { select: { personId: true } } },
  })
  if (!note) return null
  return { projectIds: note.projects.map((p) => p.projectId), personIds: note.people.map((p) => p.personId) }
}

/** Published, active notes that share a project or a person, newest first. */
export async function relatedNotes(workspaceId: string, q: RelatedQuery) {
  if (!q.projectIds.length && !q.personIds.length) return []
  return prisma.note.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      isDraft: false,
      source: { in: ["human", "voice"] },
      ...(q.excludeIds?.length && { id: { notIn: q.excludeIds } }),
      OR: [
        ...(q.projectIds.length ? [{ projects: { some: { projectId: { in: q.projectIds } } } }] : []),
        ...(q.personIds.length ? [{ people: { some: { personId: { in: q.personIds } } } }] : []),
      ],
    },
    select: noteRefSelect,
    orderBy: [{ date: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }],
    take: RELATED_LIMIT,
  })
}

/**
 * Open tasks of the same projects, or concerning the same people (linked to
 * them, to a note with them, or in a project they are members of — the same
 * rule as GET /api/tasks?personId=).
 */
export async function relatedTasks(workspaceId: string, q: RelatedQuery) {
  if (!q.projectIds.length && !q.personIds.length) return []
  const personIds = q.personIds
  return prisma.task.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      source: "human",
      status: "NOT_DONE",
      NOT: { routine: { archivedAt: { not: null } } },
      ...(q.excludeIds?.length && { id: { notIn: q.excludeIds } }),
      AND: [
        {
          OR: [
            ...(q.projectIds.length ? [{ projects: { some: { projectId: { in: q.projectIds } } } }] : []),
            ...(personIds.length
              ? [
                  { people: { some: { personId: { in: personIds } } } },
                  { note: { people: { some: { personId: { in: personIds } } } } },
                  { projects: { some: { project: { people: { some: { personId: { in: personIds } } } } } } },
                ]
              : []),
          ],
        },
        // `noteId <> X` alone would also drop the tasks without a note (NULL).
        ...(q.excludeNoteId ? [{ OR: [{ noteId: null }, { noteId: { not: q.excludeNoteId } }] }] : []),
      ],
    },
    select: { id: true, title: true, status: true, priority: true },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: RELATED_LIMIT,
  })
}
