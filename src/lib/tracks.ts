/**
 * Tracks (TRK-02, 11/12/2026): an ordered list of steps, with no dates.
 * Focus decides when the work happens; a track only knows the order. The
 * next open step shows in Tasks and at the top of the project's focus
 * session; the rest wait their turn.
 */

import { addDaysTo } from "./follow-ups"

export const MAX_TRACK_STEPS = 365
/** The minutes a step without an estimate counts for in the forecast. */
export const DEFAULT_STEP_MINUTES = 30

/**
 * When the open steps are done at `perWeek` minutes a week (weekdays only),
 * counted from `today`. Null without a pace.
 */
export function forecastFinish(minutesLeft: number, perWeek: number | null, today: string): string | null {
  if (!perWeek || perWeek <= 0) return null
  if (minutesLeft <= 0) return today
  return addDaysTo(today, Math.ceil((minutesLeft / perWeek) * 7))
}
