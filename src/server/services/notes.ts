/**
 * Notes service — the one write path for Note (AUD-22).
 *
 * Embeddings are no longer computed inline: a write that changes what is
 * embedded (title, bodyMd) or publishes a draft sets `embeddedAt = NULL`, and
 * the embedding job (services/embeddings.ts, run by GET /api/cron/embed-notes
 * every 5 min) picks those notes up. New notes start with `embeddedAt = NULL`.
 */

import { leafProjectIds } from "./project-leaf"
import { noteWrittenForEvent } from "./calendar-suggestions"
import type { CreatedVia } from "@/lib/created-via"
import type { LocationType } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { assertOwned } from "@/lib/workspace-guard"
import { defaultDb, type Db } from "./db"
import { optionalDateOnly, toDateOnly } from "./dates"
import { invalid, notFound } from "./errors"
import { promotePeople } from "./people"
import { convertTiptapJson } from "@/lib/note-body"

/** Markdown is the only body written: a legacy JSON `body` is converted, never stored. */
function resolveBodyMd(input: { body?: unknown; bodyMd?: string | null }): string | null | undefined {
  if (input.bodyMd !== undefined) return input.bodyMd
  if (input.body === undefined) return undefined
  if (input.body === null) return null
  return convertTiptapJson(input.body).markdown || null
}

/** The shape note responses have always included. */
export const noteInclude = {
  projects: { include: { project: { include: { parent: { select: { id: true, name: true } } } } } },
  people: { include: { person: true } },
} as const

const LOCATION_TYPES = ["LOCATION", "VOICE_CALL", "VIDEO_CALL"] as const

function parseLocationType(v: unknown): LocationType | null | undefined {
  if (v === undefined) return undefined
  if (v === null || v === "") return null
  if ((LOCATION_TYPES as readonly unknown[]).includes(v)) return v as LocationType
  throw invalid(`Invalid location type: ${String(v)}`)
}

const finiteOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)

/** "human" (default), "agent" (hidden memory notes), "voice", or an agent session name. */
export type NoteSource = string

export interface NoteInput {
  title?: string | null
  /**
   * Legacy TipTap JSON body — accepted from old clients only, converted to
   * `bodyMd` (when no bodyMd is given) and never stored (NOT-20).
   */
  body?: unknown
  /** Canonical Markdown body. */
  bodyMd?: string | null
  date?: string | Date | null
  time?: string | null
  locationType?: string | null
  locationValue?: string | null
  /** NOT-15: the call link, apart from the platform name. */
  locationLink?: string | null
  /** NOT-16: coordinates of an in-person place. */
  locationLat?: number | null
  locationLng?: number | null
  /** NOT-03: end of the calendar event. */
  eventEndAt?: string | Date | null
  isDraft?: boolean
  needsReview?: boolean
  calendarEventId?: string | null
  projectIds?: string[]
  personIds?: string[]
  source?: NoteSource
  /** How it was created (APP default; MCP shows a badge). */
  createdVia?: CreatedVia
}

export interface CreateNoteOptions {
  /** Return a note with the same title/date/time/draft state created this recently (double-submit guard). */
  idempotencyWindowMs?: number
  /** Extra journal metadata, e.g. { origin: "calendar" }. */
  journalMeta?: Record<string, unknown>
  /** Run inside a transaction (the Meet import creates the note with its MeetingRecord). */
  db?: Db
}

type NoteWithLinks = Awaited<ReturnType<typeof findNoteWithLinks>>
async function findNoteWithLinks(db: Db, workspaceId: string, id: string) {
  return db.note.findFirst({ where: { id, workspaceId }, include: noteInclude })
}

/** Creates a note. Returns `{ note, created: false }` when the idempotency window found a twin. */
export async function createNote(
  workspaceId: string,
  input: NoteInput,
  opts: CreateNoteOptions = {},
): Promise<{ note: NonNullable<NoteWithLinks>; created: boolean }> {
  const db = opts.db ?? defaultDb
  const projectIds = await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", input.projectIds))
  const personIds = await assertOwned(workspaceId, "person", input.personIds)
  const title = input.title?.trim() ? input.title : "Untitled Note"
  const date = toDateOnly(input.date)
  const isDraft = input.isDraft ?? false
  const source = input.source ?? "human"

  const bodyMd = resolveBodyMd(input) ?? null

  if (opts.idempotencyWindowMs) {
    // A twin is the same submission: same fields, body and source, still
    // active. An archived note or a different body is a new note.
    const twin = await db.note.findFirst({
      where: {
        workspaceId,
        archivedAt: null,
        title,
        bodyMd,
        source,
        date,
        time: input.time ?? null,
        isDraft,
        createdAt: { gte: new Date(Date.now() - opts.idempotencyWindowMs) },
      },
      include: noteInclude,
    })
    if (twin) return { note: twin, created: false }
  }

  const note = await db.note.create({
    data: {
      workspaceId,
      title,
      bodyMd,
      date,
      time: input.time ?? null,
      locationType: parseLocationType(input.locationType) ?? null,
      locationValue: input.locationValue ?? null,
      locationLink: input.locationLink ?? null,
      locationLat: finiteOrNull(input.locationLat),
      locationLng: finiteOrNull(input.locationLng),
      eventEndAt: input.eventEndAt ? new Date(input.eventEndAt) : null,
      isDraft,
      needsReview: input.needsReview ?? false,
      calendarEventId: input.calendarEventId ?? null,
      source,
      createdVia: input.createdVia ?? "APP",
      embeddedAt: null,
      projects: projectIds.length ? { create: projectIds.map((projectId) => ({ projectId })) } : undefined,
      people: personIds.length ? { create: personIds.map((personId) => ({ personId })) } : undefined,
    },
    include: noteInclude,
  })

  await logJournalEntry(workspaceId, "CREATED", "NOTE", note.id, {
    title: note.title,
    ...(source !== "human" && { source }),
    ...opts.journalMeta,
  }, db)
  await promotePeople(workspaceId, personIds, db)
  // A note for an event means its series is not being ignored (NOT-14).
  if (note.calendarEventId && !opts.db) await noteWrittenForEvent(workspaceId, note.calendarEventId).catch(() => {})
  return { note, created: true }
}

export interface NoteUpdate extends Omit<NoteInput, "source" | "title"> {
  title?: string
  /** Only `null` is honoured: un-archive. Archiving goes through archiveNote. */
  archivedAt?: null
}

/**
 * Partial update. A save that only re-sends the stored bodyMd is a no-op, so
 * updatedAt and the journal only move on real edits. Resets embeddedAt when
 * the title or bodyMd actually change, a draft is published, or the linked
 * projects change (UNI-06: that can make the note restricted, or not).
 */
export async function updateNote(workspaceId: string, id: string, update: NoteUpdate): Promise<NonNullable<NoteWithLinks>> {
  const { body: legacyBody, ...rest } = update
  const body: Omit<NoteUpdate, "body"> = { ...rest, bodyMd: resolveBodyMd({ body: legacyBody, bodyMd: update.bodyMd }) }
  const existing = await prisma.note.findFirst({
    where: { id, workspaceId },
    include: { projects: { select: { projectId: true } } },
  })
  if (!existing) throw notFound()

  const keys = Object.keys(body).filter((k) => body[k as keyof typeof body] !== undefined)
  if (keys.length === 1 && keys[0] === "bodyMd" && body.bodyMd === existing.bodyMd) {
    return (await findNoteWithLinks(prisma, workspaceId, id))!
  }

  const projectIds = body.projectIds ? await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", body.projectIds)) : null
  const personIds = body.personIds ? await assertOwned(workspaceId, "person", body.personIds) : null
  const date = optionalDateOnly(body.date)
  const locationType = parseLocationType(body.locationType)

  const contentChanged =
    (body.title !== undefined && body.title !== existing.title) ||
    (body.bodyMd !== undefined && body.bodyMd !== existing.bodyMd)
  const published = body.isDraft === false && existing.isDraft
  const before = new Set((existing.projects ?? []).map((p) => p.projectId))
  const projectsChanged = !!projectIds && (projectIds.length !== before.size || projectIds.some((p) => !before.has(p)))
  const reembed = contentChanged || published || projectsChanged

  const note = await prisma.note.update({
    where: { id },
    data: {
      ...(body.title !== undefined && { title: body.title }),
      ...(body.bodyMd !== undefined && { bodyMd: body.bodyMd }),
      ...(date !== undefined && { date }),
      ...(body.time !== undefined && { time: body.time }),
      ...(locationType !== undefined && { locationType }),
      ...(body.locationValue !== undefined && { locationValue: body.locationValue }),
      ...(body.locationLink !== undefined && { locationLink: body.locationLink }),
      ...(body.locationLat !== undefined && { locationLat: finiteOrNull(body.locationLat) }),
      ...(body.locationLng !== undefined && { locationLng: finiteOrNull(body.locationLng) }),
      ...(body.eventEndAt !== undefined && { eventEndAt: body.eventEndAt ? new Date(body.eventEndAt) : null }),
      ...(body.isDraft !== undefined && { isDraft: body.isDraft }),
      ...(typeof body.needsReview === "boolean" && { needsReview: body.needsReview }),
      ...(body.calendarEventId !== undefined && { calendarEventId: body.calendarEventId }),
      ...(body.archivedAt === null && { archivedAt: null }),
      ...(reembed && { embeddedAt: null }),
      ...(projectIds && { projects: { deleteMany: {}, create: projectIds.map((projectId) => ({ projectId })) } }),
      ...(personIds && { people: { deleteMany: {}, create: personIds.map((personId) => ({ personId })) } }),
    },
    include: noteInclude,
  })

  await logJournalEntry(workspaceId, "EDITED", "NOTE", id, { title: note.title })
  if (personIds) await promotePeople(workspaceId, personIds)
  return note
}

/** Adds links without removing existing ones; returns the ids actually new. */
export async function addNoteLinks(
  workspaceId: string,
  id: string,
  links: { projectIds?: string[]; personIds?: string[] },
): Promise<void> {
  const note = await prisma.note.findFirst({ where: { id, workspaceId }, select: { id: true, title: true } })
  if (!note) throw notFound()
  const projectIds = await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", links.projectIds))
  const personIds = await assertOwned(workspaceId, "person", links.personIds)
  let addedProjects = 0
  let addedPeople = 0
  if (projectIds.length) {
    const added = await prisma.noteProject.createMany({ data: projectIds.map((projectId) => ({ noteId: id, projectId })), skipDuplicates: true })
    addedProjects = added.count
    // UNI-06: a new project may make the note restricted; let the embedding job re-check it.
    if (added.count > 0) await prisma.note.updateMany({ where: { id, workspaceId }, data: { embeddedAt: null } })
  }
  if (personIds.length) {
    const added = await prisma.notePerson.createMany({ data: personIds.map((personId) => ({ noteId: id, personId })), skipDuplicates: true })
    addedPeople = added.count
    await promotePeople(workspaceId, personIds)
  }
  if (addedProjects || addedPeople) {
    await logJournalEntry(workspaceId, "EDITED", "NOTE", id, {
      title: note.title, action: "linked", ...(addedProjects && { projectIds }), ...(addedPeople && { personIds }),
    })
  }
}

export async function archiveNote(workspaceId: string, id: string) {
  const existing = await prisma.note.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()
  const note = await prisma.note.update({ where: { id }, data: { archivedAt: new Date() } })
  await logJournalEntry(workspaceId, "ARCHIVED", "NOTE", id, { title: existing.title })
  return note
}
