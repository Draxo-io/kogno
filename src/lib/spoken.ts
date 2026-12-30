/**
 * spoken.ts — short sentences for voice (VOZ-01): every MCP write tool
 * confirms in one sentence what was saved and where, the way it is read out
 * in the car. Pure, English (the project's language).
 */

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** "2026-10-09" → "Friday 9 October" (the year only when it is not `today`'s). */
export function spokenDay(day: string | null | undefined, today?: string): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return null
  const [y, m, d] = day.slice(0, 10).split("-").map(Number)
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  const sameYear = today ? today.slice(0, 4) === String(y) : true
  return `${wd} ${d} ${MONTHS[m - 1]}${sameYear ? "" : ` ${y}`}`
}

/** “Title” in typographic quotes, trimmed and shortened for speech. */
export function quoted(title: string | null | undefined, max = 80): string {
  const t = (title ?? "").replace(/\s+/g, " ").trim()
  if (!t) return "it"
  return `“${t.length > max ? `${t.slice(0, max - 1)}…` : t}”`
}

/** Joins with commas and a final "and". */
export function listSpoken(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ""
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
