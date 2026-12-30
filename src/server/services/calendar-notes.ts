/**
 * The note of a calendar event (NOT-04 / NOT-10): created pre-filled from the
 * event (title, date, time, platform and link, people, project) and linked by
 * its event id, so the Meet import joins it without review. Used by
 * POST /api/calendar/notes (bar, push screen, quick screen) and by the MCP's
 * add_meeting_note (VOZ-01).
 *
 * `text` (a quick note): the body is just that text; otherwise it starts
 * blank. Every attendee lands in People (NOT-24): Kogno contacts by email,
 * and a new contact for an unknown email. Idempotent per event: when a
 * note already exists, a quick note's text is appended to it.
 *
 * `asAgenda` (NOT-22, Notes → Meetings, before the meeting): an agenda — a
 * draft with an empty body — instead of the minutes. When the meeting starts,
 * "Start" turns that same note into the minutes.
 */

import { leafProjectIds } from "./project-leaf"
import { prisma } from "@/lib/prisma"
import { assertOwned } from "@/lib/workspace-guard"
import type { CreatedVia } from "@/lib/created-via"
import { createNote, updateNote } from "./notes"
import { attachCalendarFiles } from "./attachments"
import { invalid } from "./errors"
import { findOrCreatePersonByEmail } from "./people"

export interface CalendarNoteInput {
  eventId?: string | null
  title?: string | null
  date?: string | null
  time?: string | null
  end?: string | null
  locationType?: string | null
  locationValue?: string | null
  locationLink?: string | null
  text?: string | null
  personIds?: string[]
  projectIds?: string[]
  attendees?: { email: string; displayName?: string }[]
  driveFiles?: unknown[]
}

export async function saveCalendarNote(
  workspaceId: string,
  input: CalendarNoteInput,
  opts: { createdVia?: CreatedVia; origin?: string; asAgenda?: boolean } = {},
): Promise<{ id: string; alreadyExisted: boolean; title: string; isDraft: boolean }> {
  const eventId = input.eventId
  if (!eventId) throw invalid("missing_event_id")
  const quickText = typeof input.text === "string" ? input.text.trim() : ""

  const owned = {
    projectIds: await leafProjectIds(workspaceId, await assertOwned(workspaceId, "project", input.projectIds ?? [])),
    personIds: await assertOwned(workspaceId, "person", input.personIds ?? []),
  }

  const existing = await prisma.note.findFirst({
    where: { workspaceId, calendarEventId: eventId, archivedAt: null },
    select: { id: true, bodyMd: true, title: true, isDraft: true },
  })
  if (existing) {
    if (quickText) {
      await updateNote(workspaceId, existing.id, {
        bodyMd: existing.bodyMd?.trim() ? `${existing.bodyMd.trimEnd()}\n\n${quickText}` : quickText,
      })
    }
    return { id: existing.id, alreadyExisted: true, title: existing.title, isDraft: existing.isDraft }
  }

  // NOT-24: attendees go to the note's People (a contact is created for an
  // email Kogno doesn't know yet), never into the body. Minutes and agendas
  // start blank; a quick note's body is just its text.
  for (const a of input.attendees ?? []) {
    if (!a.email?.trim()) continue
    const { person } = await findOrCreatePersonByEmail(workspaceId, a.email, async () => ({ name: a.displayName?.trim() || undefined }))
    if (!owned.personIds.includes(person.id)) owned.personIds.push(person.id)
  }
  const bodyMd = quickText || undefined

  const { note } = await createNote(
    workspaceId,
    {
      title: input.title || "Untitled meeting",
      bodyMd,
      calendarEventId: eventId,
      date: input.date ?? undefined,
      time: input.time ?? null,
      locationType: input.locationType ?? null,
      locationValue: input.locationValue ?? null,
      locationLink: input.locationLink ?? null,
      eventEndAt: input.end ?? null,
      // The meeting is happening or happened — these are minutes, not an
      // agenda — unless an agenda is asked for, before the meeting (NOT-22).
      isDraft: !!opts.asAgenda,
      ...(opts.createdVia && { createdVia: opts.createdVia }),
      ...owned,
    },
    { journalMeta: { origin: opts.origin ?? (opts.asAgenda ? "calendar-agenda" : quickText ? "calendar-quick" : "calendar"), ...(opts.asAgenda && { kind: "agenda" }) } },
  )
  if (Array.isArray(input.driveFiles) && input.driveFiles.length) {
    await attachCalendarFiles(workspaceId, note.id, input.driveFiles as Parameters<typeof attachCalendarFiles>[2])
  }
  return { id: note.id, alreadyExisted: false, title: note.title, isDraft: note.isDraft }
}
