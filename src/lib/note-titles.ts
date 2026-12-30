/**
 * note-titles.ts
 * NOT-13: the titles a project repeats ("Weekly Acme meeting 29/09" counts
 * as "Weekly Acme meeting"), with how often and when they were last used.
 * Pure module, safe for tests and client code.
 */

import { normalizeSearch } from "./utils"

const MONTHS = "jan|feb|fev|mar|apr|abr|may|mai|jun|jul|aug|ago|sep|set|oct|out|nov|dec|dez"
const DATE_PATTERNS = [
  /\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b/g, // 2026-09-29
  /\b\d{1,2}[-/.]\d{1,2}(?:[-/.]\d{2,4})?\b/g, // 29/09, 29/09/2026, 29-09-26
  new RegExp(`\\b\\d{1,2}\\s*(?:de\\s+)?(?:${MONTHS})[a-zç]*\\.?(?:\\s*(?:de\\s+)?\\d{4})?\\b`, "gi"), // 29 set, 29 de setembro de 2026
  new RegExp(`\\b(?:${MONTHS})[a-zç]*\\.?\\s+\\d{1,2}(?:,?\\s*\\d{4})?\\b`, "gi"), // Sep 29, 2026
]

/** The title without dates, and without the separators they leave behind. */
export function stripDates(title: string): string {
  let s = title
  for (const re of DATE_PATTERNS) s = s.replace(re, " ")
  return s
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|:·,]+|[\s\-–—|:·,]+$/g, "")
    .trim()
}

/** The key two titles share when they are "the same meeting". */
export function normalizeTitle(title: string): string {
  return normalizeSearch(stripDates(title)).replace(/\s+/g, " ").trim()
}

export interface TitledNote {
  id: string
  title: string
  date: Date | string | null
  createdAt?: Date | string
}

export interface FrequentTitle<T extends TitledNote> {
  key: string
  /** The latest spelling, without dates. */
  title: string
  count: number
  lastDate: string | null
  /** The latest note with this title (its people and place are reused). */
  last: T
}

const time = (n: TitledNote) => new Date(n.date ?? n.createdAt ?? 0).getTime()

/** Titles by how often they repeat, then by recency. Untitled notes don't count. */
export function frequentTitles<T extends TitledNote>(notes: T[], limit = 8): FrequentTitle<T>[] {
  const groups = new Map<string, FrequentTitle<T>>()
  for (const note of notes) {
    const key = normalizeTitle(note.title)
    if (!key || key === "untitled note" || key === "untitled meeting") continue
    const g = groups.get(key)
    if (!g) {
      groups.set(key, { key, title: stripDates(note.title), count: 1, lastDate: note.date ? new Date(note.date).toISOString().slice(0, 10) : null, last: note })
      continue
    }
    g.count++
    if (time(note) > time(g.last)) {
      g.last = note
      g.title = stripDates(note.title)
      g.lastDate = note.date ? new Date(note.date).toISOString().slice(0, 10) : g.lastDate
    }
  }
  return [...groups.values()]
    .sort((a, b) => b.count - a.count || time(b.last) - time(a.last))
    .slice(0, limit)
}

/** Suggestions for what has been typed so far (all of them before typing). */
export function filterTitles<T extends TitledNote>(titles: FrequentTitle<T>[], typed: string): FrequentTitle<T>[] {
  const q = normalizeSearch(typed.trim())
  if (!q) return titles
  return titles.filter((t) => t.key.includes(q) && t.key !== q)
}

/** The frequent title a typed title matches exactly (normalized), if any. */
export function matchTitle<T extends TitledNote>(titles: FrequentTitle<T>[], typed: string): FrequentTitle<T> | null {
  const key = normalizeTitle(typed)
  return key ? titles.find((t) => t.key === key) ?? null : null
}
