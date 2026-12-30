export function startOfDay(date: Date): Date {
  const d = new Date(date)
  d.setHours(0, 0, 0, 0)
  return d
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function isBefore(a: Date, b: Date): boolean {
  return startOfDay(a) < startOfDay(b)
}

export function formatColumnDate(date: Date, today: Date): string {
  const short = date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
  if (isSameDay(date, today)) return `Today, ${short}`
  if (isSameDay(date, addDays(today, 1))) return `Tomorrow, ${short}`
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })
}

export function formatShortDate(date: Date): string {
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

/**
 * "DD/MM" of an all-day date ("YYYY-MM-DD" or the stored midnight-UTC ISO).
 * Formatted from the UTC parts: the local ones are the previous day west of UTC.
 */
export function formatDayMonth(dateStr: string): string {
  const d = new Date(dateStr)
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}
