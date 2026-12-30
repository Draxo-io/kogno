/**
 * FOC-05, "Hours to meet": the hours bank of a goal within its period (a goal
 * per day or week uses the week). What the past days missed, or did beyond
 * their quota, spreads over the quota days left, today included, so the
 * period still closes on target. Extra time counts in the user's favour; no
 * day's target goes below 0. The bank starts again each period. Pure.
 */
export interface BankDay { minutes: number; worked: number }

export function hoursBank(days: Record<string, BankDay>, today: string): { balance: number; extra: Record<string, number> } {
  let balance = 0
  const left: string[] = []
  for (const [d, q] of Object.entries(days).sort(([a], [b]) => a.localeCompare(b))) {
    if (d < today) balance += q.minutes - q.worked
    else if (q.minutes > 0 && isWeekday(d)) left.push(d)
  }
  const extra: Record<string, number> = {}
  if (!left.length || !balance) return { balance, extra }
  // Even shares; a surplus can only take a day down to 0, the rest moves on to the next days.
  let rest = balance
  for (let i = 0; i < left.length; i++) {
    const d = left[i]
    const share = Math.round(rest / (left.length - i))
    const e = Math.max(-days[d].minutes, share)
    extra[d] = e
    rest -= e
  }
  return { balance, extra }
}

const isWeekday = (d: string) => {
  const dow = new Date(`${d}T00:00:00Z`).getUTCDay()
  return dow !== 0 && dow !== 6
}

/** "40", "40m", "1h", "1h30", "1:30", "1,5h" → minutes; null when unreadable. */
export function parseMinutes(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "").replace(",", ".")
  if (!s) return null
  let m: RegExpMatchArray | null
  if ((m = s.match(/^(\d+):(\d{1,2})$/))) return Number(m[1]) * 60 + Number(m[2])
  if ((m = s.match(/^(\d+(?:\.\d+)?)h(?:(\d{1,2})(?:m|min)?)?$/))) return Math.round(Number(m[1]) * 60) + Number(m[2] ?? 0)
  if ((m = s.match(/^(\d+)(?:m|min)?$/))) return Number(m[1])
  return null
}

/**
 * Forgotten timers: a run is asked "still working?" once it has gone on
 * this long since the user was last seen (start, resume, a confirmation):
 * three times the day's target, between 1 h and 3 h.
 */
export const askAfterMinutes = (target: number) => Math.max(60, Math.min(3 * Math.max(target, 0), 180))
/** Unanswered that long after the question, the run is paused at the moment it was asked. */
export const ANSWER_GRACE_MINUTES = 30
