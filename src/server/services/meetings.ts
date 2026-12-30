/**
 * Upcoming meetings → agenda in one click (NOT-22).
 *
 * - `listUpcomingMeetings`: Notes → Meetings — the Google Calendar events of
 *   today, tomorrow and the rest of the week (the calendar.ts read, matched
 *   people and project routing), with or without guests, without the series
 *   set to "Never", the occurrences hidden ("Not now" / "Hide this one") or
 *   declined events; all-day events only with guests. Each one says whether
 *   it has an agenda (and how many points) or minutes. `includeHidden` keeps
 *   the hidden ones too, flagged `hidden: "occurrence" | "series"`.
 * - `prepareMeetingNote`: the click — opens the note linked to the event, or
 *   creates the agenda pre-filled from it (minutes, once the meeting started)
 *   through saveCalendarNote, the one write path for calendar notes.
 * - `listHomeMeetings` (HOME-01): Today's card, the last 3 that ended and
 *   the next 5 until the end of the week (`sliceHomeMeetings`).
 * - `getAgendaSuggestions`: for an occurrence of a recurring series, the
 *   points of the series' previous agenda / minutes still open and the open
 *   tasks with the agenda's people.
 */

import { prisma } from "@/lib/prisma"
import {
  allDayInstant, fetchCalendarEvent, fetchCalendarEvents, isListedMeetingEvent, toMeetingCandidates, zonedParts,
  type CalendarError, type MeetingCandidate,
} from "@/lib/calendar"
import { belongsToSeries, seriesIdOf } from "@/lib/calendar-series"
import { barAllowed, type SeriesLevel } from "@/lib/notification-rules"
import { openAgendaPoints, agendaPoints, plainPoint } from "@/lib/agenda-points"
import { defaultProjectIds, meetingNotePayload } from "@/lib/meeting-note-payload"
import { noteMarkdown, type NoteBodyFields } from "@/lib/note-body"
import { getNotificationSettings } from "./calendar-suggestions"
import { saveCalendarNote } from "./calendar-notes"
import { notFound } from "./errors"

export type MeetingDayKey = "today" | "tomorrow" | "week"

export interface UpcomingMeeting extends MeetingCandidate {
  /** null for an all-day event. */
  durationMin: number | null
  /** What the row's button says: no note yet, an agenda, or the minutes. */
  agenda: { state: "none" | "agenda" | "notes"; noteId: string | null; points: number; preview?: string[] }
  /** A recurring series: the day (YYYY-MM-DD) of its last meeting with a note, before this one. */
  lastOccurrence: string | null
  /** The project chip: the routed / default project, if any. */
  project: { id: string; name: string } | null
  /** The series' own rule (null = default); what "Unhide" / Undo restores. */
  seriesLevel: SeriesLevel | null
  /** Only with `includeHidden`: why it is hidden ("series" wins over "occurrence"). */
  hidden?: MeetingHidden
}

export type MeetingHidden = "occurrence" | "series"

export interface MeetingDay {
  key: MeetingDayKey
  /** YYYY-MM-DD of the first day of the group. */
  date: string
  meetings: UpcomingMeeting[]
}

/** "YYYY-MM-DD" plus `n` days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/**
 * The days the tab covers, in the user's time zone: today, tomorrow and the
 * rest of the week up to Sunday (on a Saturday or Sunday, at least tomorrow).
 */
export function meetingRange(now: Date, timeZone: string): { today: string; tomorrow: string; lastDay: string } {
  const today = zonedParts(now.toISOString(), timeZone).date
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() // 0 = Sunday
  const toSunday = weekday === 0 ? 0 : 7 - weekday
  const tomorrow = addDays(today, 1)
  const sunday = addDays(today, toSunday)
  return { today, tomorrow, lastDay: sunday < tomorrow ? tomorrow : sunday }
}

export function dayKeyOf(date: string, range: { today: string; tomorrow: string }): MeetingDayKey {
  if (date <= range.today) return "today"
  if (date === range.tomorrow) return "tomorrow"
  return "week"
}

export async function listUpcomingMeetings(
  workspaceId: string,
  userId: string,
  now = new Date(),
  opts: { includeHidden?: boolean } = {},
): Promise<{ days: MeetingDay[]; timeZone: string; hiddenCount: number; error?: CalendarError }> {
  const { timeZone } = await getNotificationSettings(workspaceId)
  const range = meetingRange(now, timeZone)
  const read = await readMeetings(workspaceId, userId, range.today, addDays(range.lastDay, 1), now, timeZone)
  if (read.error) return { days: [], timeZone, hiddenCount: 0, error: read.error }

  const days = new Map<MeetingDayKey, MeetingDay>()
  let hiddenCount = 0
  for (const meeting of read.meetings) {
    if (meeting.hidden) {
      hiddenCount++
      if (!opts.includeHidden) continue
    }
    const key = dayKeyOf(meeting.date, range)
    const day = days.get(key) ?? { key, date: key === "today" ? range.today : key === "tomorrow" ? range.tomorrow : meeting.date, meetings: [] }
    day.meetings.push(meeting)
    days.set(key, day)
  }
  const order: MeetingDayKey[] = ["today", "tomorrow", "week"]
  return {
    days: order.filter((k) => days.has(k)).map((k) => {
      const d = days.get(k)!
      d.meetings.sort(byDayThenStart)
      return d
    }),
    timeZone,
    hiddenCount,
  }
}

/** All-day events first in their day, then by start. */
const byDayThenStart = (a: UpcomingMeeting, b: UpcomingMeeting) =>
  a.date.localeCompare(b.date) || Number(!a.allDay) - Number(!b.allDay) || a.start.localeCompare(b.start)

/**
 * The calendar's meetings of the days [fromDay, toDay) as UpcomingMeeting,
 * hidden ones flagged (`hidden`), in calendar order. Shared by the Meetings
 * tab and Today.
 */
async function readMeetings(
  workspaceId: string,
  userId: string,
  fromDay: string,
  toDay: string,
  now: Date,
  timeZone: string,
): Promise<{ meetings: UpcomingMeeting[]; error?: CalendarError }> {
  const fetched = await fetchCalendarEvents(
    userId,
    new Date(allDayInstant(fromDay, timeZone)),
    new Date(allDayInstant(toDay, timeZone)),
    { includeAllDayWithGuests: true, maxResults: 250 },
  )
  if ("error" in fetched) return { meetings: [], error: fetched.error }
  const candidates = await toMeetingCandidates(workspaceId, fetched.events, { now, timeZone })
  if (candidates.length === 0) return { meetings: [] }

  const seriesIds = [...new Set(candidates.map((m) => m.seriesId).filter((s): s is string => !!s))]
  const noteIds = candidates.map((m) => m.existingNoteId).filter((id): id is string => !!id)
  const [dismissed, rules, notes, seriesNotes] = await Promise.all([
    prisma.calendarDismissal.findMany({
      where: { workspaceId, eventId: { in: candidates.map((m) => m.eventId) }, undoneAt: null },
      select: { eventId: true },
    }),
    seriesIds.length
      ? prisma.calendarSeriesRule.findMany({ where: { workspaceId, seriesId: { in: seriesIds } }, select: { seriesId: true, level: true } })
      : Promise.resolve([]),
    noteIds.length
      ? prisma.note.findMany({ where: { workspaceId, id: { in: noteIds }, archivedAt: null }, select: { id: true, isDraft: true, bodyMd: true, body: true } })
      : Promise.resolve([]),
    seriesIds.length
      ? prisma.note.findMany({
          where: { workspaceId, archivedAt: null, OR: seriesIds.map((s) => ({ calendarEventId: { startsWith: `${s}_` } })) },
          select: { calendarEventId: true, date: true },
          orderBy: { date: "desc" },
          take: 300,
        })
      : Promise.resolve([]),
  ])
  const dismissedIds = new Set(dismissed.map((d) => d.eventId))
  const levelBySeries = new Map(rules.map((r) => [r.seriesId, r.level as SeriesLevel | null]))
  const noteById = new Map(notes.map((n) => [n.id, n]))

  return {
    meetings: candidates.map((m) => {
      const seriesLevel = m.seriesId ? levelBySeries.get(m.seriesId) ?? null : null
      const hidden = hiddenReason(dismissedIds.has(m.eventId), seriesLevel)
      const note = m.existingNoteId ? noteById.get(m.existingNoteId) : undefined
      const lastNote = m.seriesId
        ? seriesNotes.find((n) => n.date && belongsToSeries(n.calendarEventId, m.seriesId!) && n.calendarEventId !== m.eventId && n.date.toISOString().slice(0, 10) < m.date)
        : undefined
      const projectId = defaultProjectIds(m)[0]
      return {
        ...m,
        durationMin: m.allDay ? null : Math.max(0, Math.round((new Date(m.end).getTime() - new Date(m.start).getTime()) / 60_000)),
        agenda: note ? agendaOf(note) : { state: "none", noteId: null, points: 0 },
        lastOccurrence: lastNote?.date ? lastNote.date.toISOString().slice(0, 10) : null,
        project: projectId ? m.suggestedProjects.find((p) => p.id === projectId) ?? null : null,
        seriesLevel,
        ...(hidden && { hidden }),
      }
    }),
  }
}

// ─── Today (HOME-01) ──────────────────────────────────────

/** How far back Today looks for the recent meetings (to write or finish their minutes). */
export const HOME_LOOKBACK_DAYS = 14
export const HOME_RECENT = 3
export const HOME_UPCOMING = 5

/**
 * Today's meetings card: the last HOME_RECENT meetings that ended and the
 * next HOME_UPCOMING (running or not started) until the end of the week,
 * never the hidden ones. Timed meetings only for "recent" (an all-day event
 * of today is not over); all-day events of the coming days count as upcoming.
 */
export function sliceHomeMeetings(
  meetings: UpcomingMeeting[],
  limits: { recent?: number; upcoming?: number } = {},
): { recent: UpcomingMeeting[]; upcoming: UpcomingMeeting[] } {
  const shown = meetings.filter((m) => !m.hidden).sort(byDayThenStart)
  const ended = shown.filter((m) => m.status === "ended" && !m.allDay)
  const next = shown.filter((m) => m.status !== "ended" || m.allDay)
  return {
    recent: ended.slice(-(limits.recent ?? HOME_RECENT)),
    upcoming: next.slice(0, limits.upcoming ?? HOME_UPCOMING),
  }
}

export async function listHomeMeetings(
  workspaceId: string,
  userId: string,
  now = new Date(),
): Promise<{ recent: UpcomingMeeting[]; upcoming: UpcomingMeeting[]; today: string; timeZone: string; error?: CalendarError }> {
  const { timeZone } = await getNotificationSettings(workspaceId)
  const range = meetingRange(now, timeZone)
  const read = await readMeetings(workspaceId, userId, addDays(range.today, -HOME_LOOKBACK_DAYS), addDays(range.lastDay, 1), now, timeZone)
  if (read.error) return { recent: [], upcoming: [], today: range.today, timeZone, error: read.error }
  // An all-day event of a past day is over.
  const meetings = read.meetings.filter((m) => !(m.allDay && m.date < range.today))
  return { ...sliceHomeMeetings(meetings), today: range.today, timeZone }
}

const PREVIEW_POINTS = 2

/** An agenda (draft) counts its points and previews the first ones; minutes only say they exist. */
function agendaOf(note: { id: string; isDraft: boolean } & NoteBodyFields): UpcomingMeeting["agenda"] {
  if (!note.isDraft) return { state: "notes", noteId: note.id, points: 0 }
  const points = agendaPoints(noteMarkdown(note))
  return {
    state: "agenda",
    noteId: note.id,
    points: points.length,
    preview: points.slice(0, PREVIEW_POINTS).map((p) => plainPoint(p.text)).filter(Boolean),
  }
}

/**
 * Why a meeting is left out of the tab: its series is set to "Never" (the
 * bar's rule, `barAllowed`) or this occurrence was hidden. Not having guests
 * never hides a meeting.
 */
export function hiddenReason(dismissed: boolean, seriesLevel: SeriesLevel | null | undefined): MeetingHidden | null {
  if (!barAllowed(seriesLevel)) return "series"
  if (dismissed) return "occurrence"
  return null
}

/**
 * The click on a meeting: its note when one exists; otherwise a new agenda
 * (before the meeting) or the minutes (once it started), pre-filled from the
 * event: title, date and time, platform and link, the invitees that exist in
 * Kogno, the routed project.
 */
export async function prepareMeetingNote(
  workspaceId: string,
  userId: string,
  eventId: string,
  now = new Date(),
): Promise<{ id: string; created: boolean; isDraft: boolean }> {
  const ev = await fetchCalendarEvent(userId, eventId)
  if (!ev || !isListedMeetingEvent(ev)) throw notFound("Event not found")
  const settings = await getNotificationSettings(workspaceId)
  const [m] = await toMeetingCandidates(workspaceId, [ev], { now, timeZone: settings.timeZone })
  if (m.existingNoteId) return { id: m.existingNoteId, created: false, isDraft: !!m.existingNoteIsDraft }
  const asAgenda = m.status === "upcoming"
  const payload = { ...meetingNotePayload(m), time: m.time || null }
  const res = await saveCalendarNote(workspaceId, payload, { asAgenda, origin: asAgenda ? "meetings-agenda" : "meetings-notes" })
  return { id: res.id, created: !res.alreadyExisted, isDraft: res.isDraft }
}

export interface AgendaSuggestions {
  /** The series' previous meeting with a note, or null (not a series, or its first). */
  lastMeeting: { noteId: string; title: string; date: string | null } | null
  /** Its points still open, not already in this agenda. */
  points: string[]
  /** Open tasks with the agenda's people (my tasks about them and their follow-ups). */
  tasksByPerson: { person: { id: string; name: string }; tasks: { id: string; title: string }[] }[]
}

const MAX_POINTS = 10
const MAX_TASKS_PER_PERSON = 5

/** "From the last meeting, still open" for an agenda of a recurring series. */
export async function getAgendaSuggestions(workspaceId: string, noteId: string): Promise<AgendaSuggestions> {
  const note = await prisma.note.findFirst({
    where: { id: noteId, workspaceId, archivedAt: null },
    select: {
      id: true, date: true, createdAt: true, calendarEventId: true, bodyMd: true, body: true,
      people: { select: { person: { select: { id: true, name: true, archivedAt: true } } } },
    },
  })
  if (!note) throw notFound("Note not found")
  const empty: AgendaSuggestions = { lastMeeting: null, points: [], tasksByPerson: [] }
  const seriesId = seriesIdOf(note.calendarEventId)
  if (!seriesId) return empty

  const previous = await prisma.note.findFirst({
    where: {
      workspaceId,
      archivedAt: null,
      id: { not: note.id },
      calendarEventId: { startsWith: `${seriesId}_` },
      ...(note.date ? { date: { lt: note.date } } : { createdAt: { lt: note.createdAt } }),
    },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    select: { id: true, title: true, date: true, bodyMd: true, body: true },
  })
  const currentMd = noteMarkdown(note)
  const points = previous ? openAgendaPoints(noteMarkdown(previous), currentMd).slice(0, MAX_POINTS) : []

  const people = note.people.map((p) => p.person).filter((p) => !p.archivedAt)
  let tasksByPerson: AgendaSuggestions["tasksByPerson"] = []
  if (people.length) {
    const ids = people.map((p) => p.id)
    const tasks = await prisma.task.findMany({
      where: {
        workspaceId,
        archivedAt: null,
        status: "NOT_DONE",
        source: { not: "agent" },
        OR: [{ people: { some: { personId: { in: ids } } } }, { assigneePersonId: { in: ids } }],
      },
      select: { id: true, title: true, assigneePersonId: true, people: { select: { personId: true } } },
      orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: 60,
    })
    const inAgenda = new Set(agendaPoints(currentMd).map((p) => p.text.trim().toLowerCase()))
    const used = new Set<string>()
    tasksByPerson = people
      .map((person) => {
        const mine = tasks
          .filter((t) => !used.has(t.id) && !inAgenda.has(t.title.trim().toLowerCase()))
          .filter((t) => t.assigneePersonId === person.id || t.people.some((p) => p.personId === person.id))
          .slice(0, MAX_TASKS_PER_PERSON)
        mine.forEach((t) => used.add(t.id))
        return { person: { id: person.id, name: person.name }, tasks: mine.map((t) => ({ id: t.id, title: t.title })) }
      })
      .filter((g) => g.tasks.length > 0)
  }

  return {
    lastMeeting: previous ? { noteId: previous.id, title: previous.title, date: previous.date ? previous.date.toISOString().slice(0, 10) : null } : null,
    points,
    tasksByPerson,
  }
}
