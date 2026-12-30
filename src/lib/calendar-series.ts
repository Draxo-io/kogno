/**
 * calendar-series.ts
 * Recurring Google Calendar events (NOT-05, NOT-11, NOT-14).
 *
 * An occurrence of a recurring event has the id `<series>_<start>` (e.g.
 * `abc123_20261005T090000Z`, or `abc123_20261005` for all-day ones), and
 * Calendar also returns `recurringEventId` = `<series>`. Kogno stores the
 * occurrence id on each note (Note.calendarEventId), so the notes of a series
 * are the ones whose id starts with `<series>_`.
 *
 * Pure module: no database, safe for tests and client code.
 */

const INSTANCE = /^(.+)_(\d{8}(?:T\d{6}Z?)?)$/

/** The series id of an occurrence id, or null when the id is not an occurrence. */
export function seriesIdOf(eventId: string | null | undefined, recurringEventId?: string | null): string | null {
  if (recurringEventId) return recurringEventId
  if (!eventId) return null
  const m = eventId.match(INSTANCE)
  return m ? m[1] : null
}

/** True when the event id (or Calendar's recurringEventId) marks an occurrence of a series. */
export function isRecurringOccurrence(eventId: string | null | undefined, recurringEventId?: string | null): boolean {
  return seriesIdOf(eventId, recurringEventId) !== null
}

/** True when `eventId` is an occurrence of `seriesId`. */
export function belongsToSeries(eventId: string | null | undefined, seriesId: string): boolean {
  return !!eventId && (eventId === seriesId || eventId.startsWith(`${seriesId}_`))
}

export interface SeriesNote {
  id: string
  calendarEventId: string | null
  needsReview: boolean
  archivedAt?: Date | string | null
  date: Date | string | null
  title: string
  projectIds: string[]
  personIds: string[]
}

/**
 * NOT-05: the note a new occurrence inherits from — the latest reviewed
 * (not "To Review"), not archived note of the same series, other than the
 * occurrence itself.
 */
export function pickInheritanceSource<T extends SeriesNote>(
  notes: T[],
  seriesId: string,
  excludeEventId?: string | null,
): T | null {
  const time = (d: Date | string | null) => (d ? new Date(d).getTime() : 0)
  const candidates = notes.filter(
    (n) =>
      !n.needsReview &&
      !n.archivedAt &&
      belongsToSeries(n.calendarEventId, seriesId) &&
      n.calendarEventId !== excludeEventId,
  )
  candidates.sort((a, b) => time(b.date) - time(a.date))
  return candidates[0] ?? null
}

export interface Inheritance {
  projectIds: string[]
  personIds: string[]
  title: string | null
  fromNoteId: string
}

/**
 * What an occurrence takes from the series: the source's projects, its people
 * plus the ones found for this occurrence, and the source's title when the
 * event has none of its own.
 */
export function inheritFromSeries(
  source: SeriesNote,
  current: { personIds: string[]; title?: string | null },
): Inheritance {
  return {
    projectIds: [...source.projectIds],
    personIds: [...new Set([...source.personIds, ...current.personIds])],
    title: current.title?.trim() ? current.title : source.title,
    fromNoteId: source.id,
  }
}

const DAY_LABELS: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" }

/** A short label for an RRULE ("weekdays", "Mon, Wed, Fri", "weekly", "daily", …). */
export function describeRecurrence(rules: string[] | null | undefined): string | null {
  const rule = rules?.find((r) => r.startsWith("RRULE:"))
  if (!rule) return null
  const parts = Object.fromEntries(
    rule.slice(6).split(";").map((p) => p.split("=") as [string, string]),
  )
  const interval = Number(parts.INTERVAL ?? "1")
  const every = (unit: string) => (interval > 1 ? `every ${interval} ${unit}s` : unit === "day" ? "daily" : `${unit}ly`)
  switch (parts.FREQ) {
    case "DAILY":
      return every("day")
    case "WEEKLY": {
      const days = (parts.BYDAY ?? "").split(",").filter(Boolean)
      if (days.length === 5 && ["MO", "TU", "WE", "TH", "FR"].every((d) => days.includes(d))) return "weekdays"
      if (days.length > 1) return days.map((d) => DAY_LABELS[d] ?? d).join(", ")
      return every("week")
    }
    case "MONTHLY":
      return every("month")
    case "YEARLY":
      return interval > 1 ? `every ${interval} years` : "yearly"
    default:
      return null
  }
}
