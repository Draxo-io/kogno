/**
 * The body of POST /api/calendar/notes for a calendar suggestion (bar, push
 * screen, "Is this the meeting X?"). Pure, client-safe.
 */

import type { MeetingCandidate } from "./calendar"

export type MeetingSuggestion = Omit<MeetingCandidate, never>

/**
 * The projects a note for this meeting gets by default: what the routing
 * rules are certain of (UNI-04); the series' projects are a decision already
 * made (NOT-05); otherwise only a single clear project.
 */
export function defaultProjectIds(m: Pick<MeetingSuggestion, "inheritedFromNoteId" | "suggestedProjects"> & { routedProjectIds?: string[] }): string[] {
  if (m.routedProjectIds?.length) return [...m.routedProjectIds]
  if (m.inheritedFromNoteId) return m.suggestedProjects.map((p) => p.id)
  return m.suggestedProjects.length === 1 ? [m.suggestedProjects[0].id] : []
}

/**
 * `chosen` (the quick screen's chips) replaces the default people and
 * projects: the note gets exactly those.
 */
export function meetingNotePayload(m: MeetingSuggestion, text?: string, chosen?: { personIds: string[]; projectIds: string[] }) {
  return {
    eventId: m.eventId,
    title: m.title,
    date: m.date,
    time: m.time,
    end: m.end,
    locationType: m.locationType,
    locationValue: m.locationValue,
    locationLink: m.locationLink,
    personIds: chosen ? chosen.personIds : m.matchedPeople.map((p) => p.id),
    attendees: m.unmatchedAttendees,
    projectIds: chosen ? chosen.projectIds : defaultProjectIds(m),
    driveFiles: m.driveFiles,
    ...(text !== undefined && { text }),
  }
}

/** "in progress · 10:00–11:00" / "ended 20 min ago" / "ended at 09:30". */
export function meetingStatusLabel(m: Pick<MeetingSuggestion, "status" | "time" | "endTime" | "end">, now = new Date()): string {
  if (m.status === "upcoming") return `at ${m.time}`
  if (m.status === "in_progress") return `in progress · ${m.time}–${m.endTime}`
  const ago = Math.round((now.getTime() - new Date(m.end).getTime()) / 60_000)
  if (ago < 60) return `ended ${Math.max(ago, 1)} min ago`
  return `ended at ${m.endTime}`
}

/**
 * The quick screen's status line: "Now · until 10:55" while it runs,
 * "Ended 2 min ago · 10:00–10:55" after, "At 10:00–10:55" before.
 */
export function quickStatusLabel(m: Pick<MeetingSuggestion, "status" | "time" | "endTime" | "end">, now = new Date()): string {
  const span = `${m.time}–${m.endTime}`
  if (m.status === "upcoming") return `At ${span}`
  if (m.status === "in_progress") return `Now · until ${m.endTime}`
  const ago = Math.round((now.getTime() - new Date(m.end).getTime()) / 60_000)
  if (ago < 60) return `Ended ${Math.max(ago, 1)} min ago · ${span}`
  return `Ended · ${span}`
}

/** The last `max` characters of a plain text, cut at a word, with a leading "…". */
export function textTail(text: string, max = 140): string {
  const t = text.replace(/\s+/g, " ").trim()
  if (t.length <= max) return t
  const cut = t.slice(t.length - max)
  const space = cut.indexOf(" ")
  return `…${space > 0 && space < 30 ? cut.slice(space + 1) : cut}`
}
