/**
 * calendar.ts
 * Reads the user's Google Calendar and turns events into note suggestions:
 * attendees matched to known people, the likely project, the platform and
 * its link, Drive files on the invite and — for a recurring series — what the
 * last reviewed note of the series used (NOT-04, NOT-05, NOT-10, NOT-15).
 */

import { prisma } from "./prisma"
import { getGoogleAccount, googleFetch, hasScope } from "./google-token"
import { belongsToSeries, inheritFromSeries, pickInheritanceSource, seriesIdOf } from "./calendar-series"
import { platformFromLink } from "./meeting-platform"
import { driveFilesFromEvent, type CalendarAttachment } from "./drive-links"
import { routeProject, type RouteRule } from "./project-router"
import { loadProjectIndex, personIdsByEmail } from "@/server/services/project-router"

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly"
/** Lets Kogno create events (GOOGLE_FEATURE_SCOPES.calendarWrite). */
export const CALENDAR_WRITE_SCOPE = "https://www.googleapis.com/auth/calendar.events"
const EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"

export type CalendarError = "no_account" | "scope_missing" | "no_token" | "api_error"

export interface CalendarAttendee {
  email: string
  displayName?: string
  self?: boolean
  organizer?: boolean
  responseStatus?: string
}

export interface GoogleEvent {
  id: string
  summary?: string
  status?: string
  location?: string
  hangoutLink?: string
  recurringEventId?: string
  recurrence?: string[]
  start?: { dateTime?: string; date?: string }
  end?: { dateTime?: string; date?: string }
  attendees?: CalendarAttendee[]
  attachments?: CalendarAttachment[]
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] }
}

export interface MeetingCandidate {
  eventId: string
  /** The series id for an occurrence of a recurring event, else null. */
  seriesId: string | null
  title: string
  /** ISO instants. All-day events are skipped — they aren't meetings. */
  start: string
  end: string
  date: string // YYYY-MM-DD in the user's time zone
  time: string // HH:MM in the user's time zone
  endTime: string
  locationType: "LOCATION" | "VIDEO_CALL" | null
  /** The platform name ("Google Meet") for calls, the address otherwise. */
  locationValue: string | null
  /** The call link, kept apart (NOT-15). */
  locationLink: string | null
  status: "upcoming" | "in_progress" | "ended"
  hasGuests: boolean
  /** People already in Kogno, matched by attendee email (plus the series' people). */
  matchedPeople: { id: string; name: string; threeLetterCode: string; avatarUrl?: string | null }[]
  /** Attendees with no matching contact — surfaced so they can be added. */
  unmatchedAttendees: { email: string; displayName?: string }[]
  /** Projects the matched people share, most likely first (the series' projects first). */
  suggestedProjects: { id: string; name: string }[]
  /** NOT-05: the reviewed note of the series these suggestions come from. */
  inheritedFromNoteId: string | null
  /** UNI-04: the project(s) the routing rules are certain of (pre-selected); [] = the user decides. */
  routedProjectIds?: string[]
  /** Which rule decided (series, email_domain, people…), or null. */
  routedBy?: RouteRule | null
  /** Drive files attached to the invite (NOT-18). */
  driveFiles: ReturnType<typeof driveFilesFromEvent>
  /** Set when a note already covers this event. */
  existingNoteId: string | null
  /** NOT-22: that note is still an agenda (a draft), not the minutes. */
  existingNoteIsDraft?: boolean
  /** NOT-22: an all-day event (only listed when it has guests); `time`/`endTime` are "". */
  allDay?: boolean
}

/** Date and time of an instant in `timeZone` (falls back to UTC). */
export function zonedParts(iso: string, timeZone: string): { date: string; time: string } {
  const fmt = (tz: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(iso))
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = fmt(timeZone)
  } catch {
    parts = fmt("UTC")
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00"
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` }
}

/** Midnight of a calendar day ("YYYY-MM-DD") in `timeZone`, as an ISO instant. */
export function allDayInstant(day: string, timeZone: string): string {
  const utc = new Date(`${day}T00:00:00Z`)
  // The zone's offset at that moment: what the wall clock shows minus UTC.
  const shown = zonedParts(utc.toISOString(), timeZone)
  const asUtc = new Date(`${shown.date}T${shown.time}:00Z`).getTime()
  return new Date(utc.getTime() - (asUtc - utc.getTime())).toISOString()
}

export function resolveLocation(ev: GoogleEvent): { type: "LOCATION" | "VIDEO_CALL" | null; value: string | null; link: string | null } {
  const video =
    ev.hangoutLink ??
    ev.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri
  if (video) return { type: "VIDEO_CALL", value: platformFromLink(video) ?? "Video call", link: video }
  if (ev.location) {
    const asLink = platformFromLink(ev.location)
    if (asLink) return { type: "VIDEO_CALL", value: asLink, link: ev.location }
    return { type: "LOCATION", value: ev.location, link: null }
  }
  return { type: null, value: null, link: null }
}

/** Timed, not cancelled, not declined. */
export function isMeetingEvent(ev: GoogleEvent): boolean {
  if (ev.status === "cancelled") return false
  if (!ev.start?.dateTime || !ev.end?.dateTime) return false
  const me = ev.attendees?.find((a) => a.self)
  return me?.responseStatus !== "declined"
}

export const hasGuests = (ev: GoogleEvent) => (ev.attendees ?? []).some((a) => !a.self && !!a.email)

const declined = (ev: GoogleEvent) => ev.attendees?.find((a) => a.self)?.responseStatus === "declined"

/**
 * NOT-22 (Notes → Meetings): timed meetings as above, plus all-day events
 * that have guests (an all-day event alone is a reminder, not a meeting).
 */
export function isListedMeetingEvent(ev: GoogleEvent): boolean {
  if (isMeetingEvent(ev)) return true
  if (ev.status === "cancelled" || declined(ev)) return false
  return !!ev.start?.date && !!ev.end?.date && hasGuests(ev)
}

/**
 * Events of the primary calendar overlapping [timeMin, timeMax): Calendar
 * filters timeMin on the event's end and timeMax on its start.
 */
export async function fetchCalendarEvents(
  userId: string,
  timeMin: Date,
  timeMax: Date,
  opts: { includeAllDayWithGuests?: boolean; maxResults?: number } = {},
): Promise<{ events: GoogleEvent[] } | { error: CalendarError }> {
  const account = await getGoogleAccount(userId)
  if (!account) return { error: "no_account" }
  if (!hasScope(account.scope, CALENDAR_SCOPE)) return { error: "scope_missing" }
  const url = new URL(EVENTS_URL)
  url.searchParams.set("timeMin", timeMin.toISOString())
  url.searchParams.set("timeMax", timeMax.toISOString())
  url.searchParams.set("singleEvents", "true")
  url.searchParams.set("orderBy", "startTime")
  url.searchParams.set("maxResults", String(opts.maxResults ?? 50))
  url.searchParams.set("supportsAttachments", "true")
  // The account read above serves the token too (no second lookup).
  const res = await googleFetch(userId, url, {}, { account })
  if (!res) return { error: "no_token" }
  if (!res.ok) return { error: "api_error" }
  const data = await res.json()
  return { events: ((data.items ?? []) as GoogleEvent[]).filter(opts.includeAllDayWithGuests ? isListedMeetingEvent : isMeetingEvent) }
}

/** One event by id (any calendar event the user can read), or null. */
export async function fetchCalendarEvent(userId: string, eventId: string): Promise<GoogleEvent | null> {
  const res = await googleFetch(userId, `${EVENTS_URL}/${encodeURIComponent(eventId)}?supportsAttachments=true`)
  if (!res?.ok) return null
  return (await res.json()) as GoogleEvent
}

export interface NewCalendarEvent {
  summary: string
  /** Local date-time "YYYY-MM-DDTHH:MM" in `timeZone`; with `end`. */
  start?: string
  end?: string
  /** "YYYY-MM-DD" for an all-day event (instead of start/end); `endDate` (inclusive) for several days. */
  date?: string
  endDate?: string
  timeZone: string
  location?: string
  description?: string
  /** Popup reminders, minutes before; [] = none. */
  reminders?: number[]
}

export type CreatedCalendarEvent = {
  id: string
  summary: string
  start: string
  end: string
  link: string | null
  /** An identical event (same title and start) already existed; nothing was created. */
  alreadyExisted: boolean
}

const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

function shiftDay(day: string, by: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + by)
  return d.toISOString().slice(0, 10)
}
const nextDay = (day: string) => shiftDay(day, 1)

/** The Google event body for `input`, or the reason it is invalid. */
export function calendarEventBody(input: NewCalendarEvent): { body: Record<string, unknown> } | { invalid: string } {
  const summary = input.summary.trim()
  if (!summary) return { invalid: "summary is required" }
  let start: Record<string, string>, end: Record<string, string>
  if (input.date) {
    if (!DATE_ONLY.test(input.date) || (input.endDate && !DATE_ONLY.test(input.endDate))) return { invalid: "date must be YYYY-MM-DD" }
    if (input.endDate && input.endDate < input.date) return { invalid: "end_date is before date" }
    start = { date: input.date }
    end = { date: nextDay(input.endDate ?? input.date) }
  } else if (input.start && input.end) {
    if (!LOCAL_DATE_TIME.test(input.start) || !LOCAL_DATE_TIME.test(input.end)) return { invalid: "start and end must be YYYY-MM-DDTHH:MM (local time)" }
    if (input.end <= input.start) return { invalid: "end must be after start" }
    start = { dateTime: input.start.length === 16 ? `${input.start}:00` : input.start, timeZone: input.timeZone }
    end = { dateTime: input.end.length === 16 ? `${input.end}:00` : input.end, timeZone: input.timeZone }
  } else {
    return { invalid: "pass start and end, or date for an all-day event" }
  }
  const minutes = (input.reminders ?? [1440, 180]).filter((n) => Number.isInteger(n) && n >= 0 && n <= 40320).slice(0, 5)
  return {
    body: {
      summary,
      start,
      end,
      ...(input.location?.trim() ? { location: input.location.trim() } : {}),
      ...(input.description?.trim() ? { description: input.description.trim() } : {}),
      reminders: { useDefault: false, overrides: minutes.map((m) => ({ method: "popup", minutes: m })) },
    },
  }
}

/**
 * Creates an event on the user's primary calendar — never with guests, so
 * Google sends no invitation. An event with the same title and start that
 * already exists is returned instead of a duplicate.
 */
export async function createCalendarEvent(
  userId: string,
  input: NewCalendarEvent,
): Promise<{ event: CreatedCalendarEvent } | { error: CalendarError } | { invalid: string }> {
  const built = calendarEventBody(input)
  if ("invalid" in built) return built
  const account = await getGoogleAccount(userId)
  if (!account) return { error: "no_account" }
  if (!hasScope(account.scope, CALENDAR_WRITE_SCOPE)) return { error: "scope_missing" }
  const body = built.body as { summary: string; start: { dateTime?: string; date?: string }; end: { dateTime?: string; date?: string } }

  // Same title and start already on the calendar → reuse it.
  const search = new URL(EVENTS_URL)
  search.searchParams.set("q", body.summary)
  search.searchParams.set("singleEvents", "true")
  search.searchParams.set("maxResults", "20")
  search.searchParams.set("timeZone", input.timeZone)
  const day = (body.start.dateTime ?? body.start.date ?? "").slice(0, 10)
  search.searchParams.set("timeMin", `${shiftDay(day, -1)}T00:00:00Z`)
  search.searchParams.set("timeMax", `${shiftDay(day, 2)}T00:00:00Z`)
  const found = await googleFetch(userId, search, {}, { account })
  if (!found) return { error: "no_token" }
  if (found.ok) {
    const items = ((await found.json()).items ?? []) as (GoogleEvent & { htmlLink?: string })[]
    const wanted = body.start.date ?? null
    const same = items.find((ev) => {
      if ((ev.summary ?? "").trim().toLowerCase() !== body.summary.toLowerCase()) return false
      if (wanted) return ev.start?.date === wanted
      if (!ev.start?.dateTime) return false
      const at = zonedParts(ev.start.dateTime, input.timeZone)
      return `${at.date}T${at.time}` === body.start.dateTime!.slice(0, 16)
    })
    if (same) return { event: toCreated(same, true) }
  }

  const res = await googleFetch(userId, `${EVENTS_URL}?sendUpdates=none`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, { account })
  if (!res) return { error: "no_token" }
  if (res.status === 403) return { error: "scope_missing" }
  if (!res.ok) return { error: "api_error" }
  return { event: toCreated((await res.json()) as GoogleEvent & { htmlLink?: string }, false) }
}

function toCreated(ev: GoogleEvent & { htmlLink?: string }, alreadyExisted: boolean): CreatedCalendarEvent {
  return {
    id: ev.id,
    summary: ev.summary ?? "",
    start: ev.start?.dateTime ?? ev.start?.date ?? "",
    end: ev.end?.dateTime ?? ev.end?.date ?? "",
    link: ev.htmlLink ?? null,
    alreadyExisted,
  }
}

/** Lower-cased emails of the events' guests (not the user). */
export function attendeeEmails(events: GoogleEvent[]): string[] {
  const out = new Set<string>()
  for (const ev of events) {
    for (const att of ev.attendees ?? []) {
      if (!att.self && att.email) out.add(att.email.trim().toLowerCase())
    }
  }
  return [...out]
}

/**
 * Ids of the active people of the workspace with one of these emails, primary
 * or secondary (`emails` JSON [{ label, value }]), case-insensitive.
 */
/**
 * Turns events into note suggestions for the workspace. Only the people the
 * events need are loaded: the guests (matched by email) and those a series'
 * last note carries over — not the whole contact list.
 */
export async function toMeetingCandidates(
  workspaceId: string,
  events: GoogleEvent[],
  opts: { now?: Date; timeZone?: string } = {},
): Promise<MeetingCandidate[]> {
  const now = opts.now ?? new Date()
  const timeZone = opts.timeZone ?? "Europe/Lisbon"
  if (events.length === 0) return []

  const seriesIds = [...new Set(events.map((e) => seriesIdOf(e.id, e.recurringEventId)).filter((s): s is string => !!s))]
  const [existingNotes, seriesNotes, attendeeIds, index] = await Promise.all([
    prisma.note.findMany({
      where: { workspaceId, calendarEventId: { in: events.map((e) => e.id) }, archivedAt: null },
      select: { id: true, calendarEventId: true, isDraft: true },
    }),
    seriesIds.length
      ? prisma.note.findMany({
          where: {
            workspaceId,
            archivedAt: null,
            needsReview: false,
            OR: seriesIds.map((s) => ({ calendarEventId: { startsWith: `${s}_` } })),
          },
          select: {
            id: true, title: true, date: true, calendarEventId: true, needsReview: true, archivedAt: true,
            projects: { select: { projectId: true, project: { select: { id: true, name: true } } } },
            people: { select: { personId: true } },
          },
          orderBy: { date: "desc" },
          take: 200,
        })
      : Promise.resolve([]),
    personIdsByEmail(workspaceId, attendeeEmails(events)),
    loadProjectIndex(workspaceId),
  ])
  const indexById = new Map(index.map((p) => [p.id, p]))
  const neededIds = new Set([...attendeeIds, ...seriesNotes.flatMap((n) => n.people.map((p) => p.personId))])
  const people = neededIds.size
    ? await prisma.person.findMany({
        where: { workspaceId, archivedAt: null, id: { in: [...neededIds] } },
        select: {
          id: true, name: true, threeLetterCode: true, email: true, emails: true, avatarUrl: true,
          projects: { select: { projectId: true, project: { select: { id: true, name: true } } } },
        },
      })
    : []

  const noteByEvent = new Map(existingNotes.map((n) => [n.calendarEventId!, n]))
  const personById = new Map(people.map((p) => [p.id, p]))
  const personByEmail = new Map<string, (typeof people)[number]>()
  for (const p of people) {
    if (p.email) personByEmail.set(p.email.trim().toLowerCase(), p)
    if (Array.isArray(p.emails)) {
      for (const entry of p.emails as { value?: string }[]) {
        if (entry?.value) personByEmail.set(entry.value.trim().toLowerCase(), p)
      }
    }
  }

  return events.map((ev) => {
    // All-day events (listed only with guests) keep their calendar day as is.
    const allDay = !ev.start?.dateTime
    const start = allDay ? allDayInstant(ev.start!.date!, timeZone) : ev.start!.dateTime!
    const end = allDay ? allDayInstant(ev.end!.date!, timeZone) : ev.end!.dateTime!
    const { date, time } = allDay ? { date: ev.start!.date!, time: "" } : zonedParts(start, timeZone)
    const endTime = allDay ? "" : zonedParts(end, timeZone).time
    const loc = resolveLocation(ev)
    const seriesId = seriesIdOf(ev.id, ev.recurringEventId)

    const matched: MeetingCandidate["matchedPeople"] = []
    const unmatched: MeetingCandidate["unmatchedAttendees"] = []
    const projectHits = new Map<string, { id: string; name: string; count: number }>()
    for (const att of ev.attendees ?? []) {
      if (att.self || !att.email) continue // the user isn't a participant of their own note
      const person = personByEmail.get(att.email.trim().toLowerCase())
      if (person) {
        matched.push({ id: person.id, name: person.name, threeLetterCode: person.threeLetterCode, avatarUrl: person.avatarUrl })
        for (const pp of person.projects) {
          const prev = projectHits.get(pp.projectId)
          projectHits.set(pp.projectId, { id: pp.project.id, name: pp.project.name, count: (prev?.count ?? 0) + 1 })
        }
      } else {
        unmatched.push({ email: att.email, displayName: att.displayName })
      }
    }
    let suggestedProjects = [...projectHits.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 3)
      .map(({ id, name }) => ({ id, name }))

    // NOT-05: an occurrence of a series takes the last reviewed note's choices.
    let title = ev.summary ?? null
    let inheritedFromNoteId: string | null = null
    if (seriesId) {
      const forSeries = seriesNotes.filter((n) => belongsToSeries(n.calendarEventId, seriesId))
      const source = pickInheritanceSource(
        forSeries.map((n) => ({ ...n, projectIds: n.projects.map((p) => p.projectId), personIds: n.people.map((p) => p.personId) })),
        seriesId,
        ev.id,
      )
      if (source) {
        const inh = inheritFromSeries(source, { personIds: matched.map((m) => m.id), title })
        inheritedFromNoteId = inh.fromNoteId
        title = inh.title
        const sourceNote = forSeries.find((n) => n.id === source.id)!
        suggestedProjects = sourceNote.projects.map((p) => ({ id: p.project.id, name: p.project.name }))
        for (const id of inh.personIds) {
          const p = personById.get(id)
          if (p && !matched.some((m) => m.id === id)) {
            matched.push({ id: p.id, name: p.name, threeLetterCode: p.threeLetterCode, avatarUrl: p.avatarUrl })
          }
        }
      }
    }

    // UNI-04: one rule set — explicit, folder, series (NOT-05), attendee
    // domain, people. Only a certain answer is pre-selected.
    const route = routeProject(
      {
        seriesProjectIds: inheritedFromNoteId ? suggestedProjects.map((p) => p.id) : [],
        emails: (ev.attendees ?? []).filter((a) => !a.self && a.email).map((a) => a.email),
        personIds: matched.map((m) => m.id),
      },
      index,
    )
    const routedProjectIds = route.needsReview ? [] : route.projectIds
    for (const id of [...routedProjectIds].reverse()) {
      const p = indexById.get(id)
      if (p && !suggestedProjects.some((s) => s.id === id)) suggestedProjects = [{ id, name: p.name }, ...suggestedProjects]
    }

    const status: MeetingCandidate["status"] =
      new Date(start) > now ? "upcoming" : new Date(end) > now ? "in_progress" : "ended"
    return {
      eventId: ev.id,
      seriesId,
      title: title ?? "Untitled meeting",
      start,
      end,
      date,
      time,
      endTime,
      locationType: loc.type,
      locationValue: loc.value,
      locationLink: loc.link,
      status,
      hasGuests: hasGuests(ev),
      matchedPeople: matched,
      unmatchedAttendees: unmatched,
      suggestedProjects,
      inheritedFromNoteId,
      routedProjectIds,
      routedBy: routedProjectIds.length ? route.rule : null,
      driveFiles: driveFilesFromEvent(ev.attachments),
      existingNoteId: noteByEvent.get(ev.id)?.id ?? null,
      ...(noteByEvent.has(ev.id) && { existingNoteIsDraft: noteByEvent.get(ev.id)!.isDraft }),
      ...(allDay && { allDay: true }),
    }
  })
}

/**
 * Meetings that ended at most `lookbackHours` ago or are still running —
 * the ones worth suggesting a note for.
 */
export async function getMeetingsNeedingMinutes(
  userId: string,
  workspaceId: string,
  lookbackHours = 2,
  timeZone?: string,
): Promise<{ meetings: MeetingCandidate[] } | { error: CalendarError }> {
  const now = new Date()
  const fetched = await fetchCalendarEvents(userId, new Date(now.getTime() - lookbackHours * 3600_000), now)
  if ("error" in fetched) return fetched
  const meetings = await toMeetingCandidates(workspaceId, fetched.events, { now, timeZone })
  return { meetings: meetings.filter((m) => m.status !== "upcoming") }
}
