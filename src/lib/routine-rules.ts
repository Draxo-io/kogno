/**
 * routine-rules.ts
 * The recurrence rules of a routine, on all-day dates (midnight UTC, UTC
 * getters only). Pure: shared by the task generator, the services and the UI.
 */

const DAY_MS = 86_400_000

export interface RoutineRule {
  repeatType: string
  repeatInterval: number
  repeatDays: number[]
  repeatMonthBy: string | null
  startDate: Date
  endDate?: Date | null
}

/** Recurrence rule on all-day dates (midnight UTC): UTC getters only. */
export function matchesRepeatType(
  date: Date,
  repeatType: string,
  startDate: Date,
  repeatDays: number[],
  repeatInterval: number,
  repeatMonthBy: string | null
): boolean {
  const interval = Math.max(1, repeatInterval || 1)
  const dow = date.getUTCDay()

  switch (repeatType) {
    case "DAILY": {
      const diff = Math.round((date.getTime() - startDate.getTime()) / 86400000)
      return diff >= 0 && diff % interval === 0
    }

    case "WEEKLY": {
      const days = repeatDays.length > 0 ? repeatDays : [startDate.getUTCDay()]
      if (!days.includes(dow)) return false
      if (interval === 1) return true
      const weeksDiff = Math.floor((date.getTime() - startDate.getTime()) / (7 * 86400000))
      return weeksDiff >= 0 && weeksDiff % interval === 0
    }

    case "MONTHLY": {
      const monthsDiff =
        (date.getUTCFullYear() - startDate.getUTCFullYear()) * 12 +
        (date.getUTCMonth() - startDate.getUTCMonth())
      if (monthsDiff < 0 || monthsDiff % interval !== 0) return false
      if (repeatMonthBy === "DAY_OF_WEEK") {
        const startNth = Math.ceil(startDate.getUTCDate() / 7)
        const currNth  = Math.ceil(date.getUTCDate() / 7)
        return currNth === startNth && dow === startDate.getUTCDay()
      }
      return date.getUTCDate() === startDate.getUTCDate()
    }

    case "YEARLY": {
      const yearsDiff = date.getUTCFullYear() - startDate.getUTCFullYear()
      if (yearsDiff < 0 || yearsDiff % interval !== 0) return false
      return date.getUTCMonth() === startDate.getUTCMonth() && date.getUTCDate() === startDate.getUTCDate()
    }

    // Legacy
    case "WEEKDAY": return dow >= 1 && dow <= 5
    case "CUSTOM":  return repeatDays.length > 0 && repeatDays.includes(dow)

    default: return false
  }
}

/** The first occurrence strictly after `after` (null when the routine ends first, or none within 3 years). */
export function nextOccurrence(rule: RoutineRule, after: Date): Date | null {
  for (let i = 1; i <= 366 * 3; i++) {
    const d = new Date(after.getTime() + i * DAY_MS)
    if (rule.endDate && d > rule.endDate) return null
    if (d < rule.startDate) continue
    if (matchesRepeatType(d, rule.repeatType, rule.startDate, rule.repeatDays, rule.repeatInterval, rule.repeatMonthBy)) return d
  }
  return null
}

/**
 * RTN-02 "after I finish": the day `interval` units after `from` (days, weeks,
 * months or years by the routine's type). Month ends clamp: 31 Jan + 1 month = 28/29 Feb.
 */
export function addRepeatInterval(from: Date, repeatType: string, repeatInterval: number): Date {
  const n = Math.max(1, repeatInterval || 1)
  const y = from.getUTCFullYear(), m = from.getUTCMonth(), d = from.getUTCDate()
  const clamp = (yy: number, mm: number) => {
    const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()
    return new Date(Date.UTC(yy, mm, Math.min(d, last)))
  }
  switch (repeatType) {
    case "WEEKLY": return new Date(from.getTime() + n * 7 * DAY_MS)
    case "MONTHLY": return clamp(y, m + n)
    case "YEARLY": return clamp(y + n, m)
    default: return new Date(from.getTime() + n * DAY_MS)
  }
}
