/**
 * meet-review.ts
 * NOT-06: "To Review" only for what really needs a decision.
 *
 *   linked by calendar event id         → no review (the user's choices stay)
 *   occurrence of a reviewed series     → no review (NOT-05, inherits)
 *   linked by time, and certain         → no review
 *   linked by time, with doubt          → review
 *   new note, with a clear project      → no review
 *   new note, no history, no project    → review
 *
 * Pure module.
 */

export type MeetMatch = "event" | "time" | "none"

export function needsMeetReview(input: {
  match: MeetMatch
  timeMatchCertain?: boolean
  inherited?: boolean
  clearProject?: boolean
}): boolean {
  if (input.match === "event") return false
  if (input.inherited) return false
  if (input.match === "time") return !input.timeMatchCertain
  return !input.clearProject
}

/** A time match is certain when the titles agree, or a shared person and a start within 15 min. */
export function isTimeMatchCertain(input: { sameTitle: boolean; sharedPeople: number; gapMin: number | null }): boolean {
  if (input.sameTitle) return true
  return input.sharedPeople > 0 && input.gapMin !== null && input.gapMin <= 15
}
