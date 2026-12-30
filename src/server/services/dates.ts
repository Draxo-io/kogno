/**
 * The one date convention for all-day dates (AUD-22).
 *
 * Task.dueDate, Task.scheduledDate, Note.date, Routine.startDate and
 * Routine.endDate hold a calendar day, not an instant. They are stored as
 * **midnight UTC of that day**: `YYYY-MM-DDT00:00:00.000Z`.
 *
 * Why midnight UTC: it is what the web UI has always written (the
 * `<input type="date">` value "YYYY-MM-DD" goes through `new Date()`), and the
 * UI reads the day back with `iso.split("T")[0]`, so every row it ever wrote
 * already follows it. The MCP server used to store noon UTC and its update
 * path wrote the raw string: the same task could land on different days
 * depending on who wrote it.
 *
 * Input rule: the calendar day is the first 10 characters (`YYYY-MM-DD`) of
 * whatever string the caller sends — "2026-10-05", "2026-10-05T12:00:00Z" and
 * "2026-10-05T23:30:00-03:00" all mean 5 October, the day the caller wrote.
 * A Date object means its UTC calendar day.
 */

import { invalid } from "./errors"

const DAY_MS = 86_400_000
const DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/

/** Midnight UTC of the calendar day in `value`; null for null/empty. Throws ServiceError(400) on garbage. */
export function toDateOnly(value: unknown): Date | null {
  if (value === null || value === undefined || value === "") return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw invalid("Invalid date")
    return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()))
  }
  if (typeof value !== "string") throw invalid("Invalid date")
  const m = DATE_PREFIX.exec(value.trim())
  if (!m) throw invalid(`Invalid date: ${value}`)
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const date = new Date(Date.UTC(y, mo - 1, d))
  // Reject 2026-02-31 and friends instead of silently rolling over.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) {
    throw invalid(`Invalid date: ${value}`)
  }
  return date
}

/** Like toDateOnly, but `undefined` stays `undefined` ("field not sent"), for partial updates. */
export function optionalDateOnly(value: unknown): Date | null | undefined {
  return value === undefined ? undefined : toDateOnly(value)
}

/** "YYYY-MM-DD" for a stored all-day date. */
export function dateOnlyString(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null
}

/** The workspace's default time zone (NotificationSettings.timeZone default). */
export const DEFAULT_TIME_ZONE = "Europe/Lisbon"

/**
 * "YYYY-MM-DD" of `now` on the wall clock of `timeZone` — the user's
 * calendar day when the client didn't send one. An unknown zone falls back
 * to the default one.
 */
export function dayInTimeZone(timeZone: string | null | undefined, now: Date = new Date()): string {
  const fmt = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
  try {
    return fmt(timeZone || DEFAULT_TIME_ZONE)
  } catch {
    return fmt(DEFAULT_TIME_ZONE)
  }
}

/** Today's calendar day (UTC), in the stored form. */
export function todayDateOnly(now: Date = new Date()): Date {
  return toDateOnly(now)!
}

/** [start, end) bounds of the stored day, for range queries. */
export function dayRange(day: Date): { gte: Date; lt: Date } {
  const start = toDateOnly(day)!
  return { gte: start, lt: new Date(start.getTime() + DAY_MS) }
}
