/**
 * Labels of Notes → Meetings and of the bar's "In 30 min" (NOT-22). Pure,
 * client-safe.
 */

/** "30 min" · "1 h" · "1 h 30". */
export function durationLabel(min: number | null | undefined): string {
  if (min == null) return "All day"
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const rest = min % 60
  return rest ? `${h} h ${rest}` : `${h} h`
}

/** Minutes from `now` to an ISO instant, rounded (negative once it started). */
export function minutesUntil(iso: string, now = new Date()): number {
  return Math.round((new Date(iso).getTime() - now.getTime()) / 60_000)
}

/** "in 30 min" within the next hour, "now" while it runs, else null. */
export function soonLabel(m: { start: string; end: string; allDay?: boolean }, now = new Date()): string | null {
  if (m.allDay) return null
  const until = minutesUntil(m.start, now)
  if (until > 0 && until <= 60) return `in ${until} min`
  if (until <= 0 && minutesUntil(m.end, now) > 0) return "now"
  return null
}

export type AgendaState = "none" | "agenda" | "notes"

/** The row's button: "+ Prepare agenda" · "Continue agenda · 3 points" · "✓ Notes" (· "+ Notes" once it started). */
export function agendaButtonLabel(agenda: { state: AgendaState; points: number }, status: "upcoming" | "in_progress" | "ended"): string {
  if (agenda.state === "notes") return "✓ Notes"
  if (agenda.state === "agenda") return agenda.points > 0 ? `Continue agenda · ${agenda.points} point${agenda.points === 1 ? "" : "s"}` : "Continue agenda"
  return status === "upcoming" ? "+ Prepare agenda" : "+ Notes"
}

/** The compact chip of the phone's schedule: "+ Agenda" · "Agenda · 3" · "✓ Notes" · "+ Notes". */
export function agendaChipLabel(agenda: { state: AgendaState; points: number }, status: "upcoming" | "in_progress" | "ended"): string {
  if (agenda.state === "notes") return "✓ Notes"
  if (agenda.state === "agenda") return agenda.points > 0 ? `Agenda · ${agenda.points}` : "Agenda"
  return status === "upcoming" ? "+ Agenda" : "+ Notes"
}

/** Where today's red "now" line goes: before the first meeting that hasn't started (-1: no line). */
export function nowLineIndex(meetings: { start: string; allDay?: boolean }[], now = new Date()): number {
  const timed = meetings.filter((m) => !m.allDay)
  if (timed.length === 0) return -1
  const i = meetings.findIndex((m) => !m.allDay && new Date(m.start) > now)
  return i === -1 ? meetings.length : i
}

/** A stable colour slot (0..n-1) for a project, so its meetings share a colour. */
export function projectTone(projectId: string | null | undefined, slots: number): number | null {
  if (!projectId) return null
  let h = 0
  for (const ch of projectId) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % slots
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Wed 7 Oct" for "2026-10-07". */
export function dayLabel(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`
}

/** "30 Sep" for "2026-09-30". */
export function shortDate(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  return `${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}`
}

/** "7" for "2026-10-07" (the phone's day column). */
export function dayNumber(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDate()
}

/** "Fri" for "2026-10-09" (the "This week" rows). */
export function weekdayLabel(day: string): string {
  return WEEKDAY[new Date(`${day}T00:00:00Z`).getUTCDay()]
}

/** First names: "Bruno, Cecília". */
export function firstNames(people: { name: string }[], max = 3): string {
  const names = people.map((p) => p.name.trim().split(/\s+/)[0]).filter(Boolean)
  return names.length > max ? `${names.slice(0, max).join(", ")} +${names.length - max}` : names.join(", ")
}

/** The bar's line: "In 30 min: Weekly Acme · 10:00–10:45 · Bruno, Cecília". */
export function nextMeetingLine(m: { title: string; time: string; endTime: string; startsInMin: number; matchedPeople: { name: string }[] }): string {
  const when = m.startsInMin <= 0 ? "Starting now" : `In ${m.startsInMin} min`
  const people = firstNames(m.matchedPeople)
  return `${when}: ${m.title} · ${m.time}–${m.endTime}${people ? ` · ${people}` : ""}`
}

/** Tells the bar that Notes → Meetings shows the "In 30 min" card itself (phones). */
export const MEETINGS_TAB_EVENT = "kogno:meetings-tab"
