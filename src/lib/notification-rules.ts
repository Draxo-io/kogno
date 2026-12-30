/**
 * notification-rules.ts
 * One set of rules for the "Now on your calendar" bar and push notifications
 * (NOT-11, NOT-12, NOT-14). Pure module: no database, safe for tests and client.
 */

export type SeriesLevel = "ALL" | "BAR_ONLY" | "NEVER"

/** After this many ignored suggestions in a row, offer to silence the series. */
export const IGNORE_THRESHOLD = 3

/** The bar shows the event unless its series says NEVER. */
export function barAllowed(level: SeriesLevel | null | undefined): boolean {
  return level !== "NEVER"
}

/** Notifications only for ALL (or no rule of its own). */
export function pushAllowed(level: SeriesLevel | null | undefined): boolean {
  return level == null || level === "ALL"
}

export type SuggestionOutcome = "ignored" | "noted" | "clicked"

/** The consecutive-ignore counter after an outcome: a note resets it, a click keeps it. */
export function nextIgnoreCount(count: number, outcome: SuggestionOutcome): number {
  if (outcome === "noted") return 0
  if (outcome === "ignored") return count + 1
  return count
}

export interface RuleState {
  level: SeriesLevel | null
  ignoreCount: number
  silenceAskedAt?: Date | string | null
  lastIgnoredAt?: Date | string | null
}

/**
 * "Stop notifying?" — only for a series without a rule of its own, after
 * IGNORE_THRESHOLD ignores in a row, and not again after "Keep notifying"
 * until another IGNORE_THRESHOLD ignores happened. Never silences by itself.
 */
export function shouldSuggestSilence(rule: RuleState | null | undefined): boolean {
  if (!rule || rule.level != null) return false
  if (rule.ignoreCount < IGNORE_THRESHOLD) return false
  if (!rule.silenceAskedAt) return true
  // "Keep notifying" resets the counter, so reaching the threshold again means new ignores.
  return !!rule.lastIgnoredAt && new Date(rule.lastIgnoredAt) > new Date(rule.silenceAskedAt)
}

export function isSeriesLevel(v: unknown): v is SeriesLevel {
  return v === "ALL" || v === "BAR_ONLY" || v === "NEVER"
}
