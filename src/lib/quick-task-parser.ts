/**
 * TSK-05 — the smart Quick Task: reads a date, #project and @person out of
 * the text, in English and Portuguese, for a preview before saving.
 *
 *   "Call Cecília about the tax tomorrow #Taxes"   → task, tomorrow, project Taxes
 *   "Ligar à Cecília sexta #Impostos @Bruno"     → task, next Friday, person Bruno
 *   "@Miguel send the certificate wednesday"      → follow-up: Miguel delivers it,
 *                                                      by next Wednesday (their deadline)
 *
 * Dates: today/hoje, tomorrow/amanhã, day after tomorrow/depois de amanhã,
 * weekdays (monday…sunday, segunda…domingo, with or without "-feira" and an
 * optional on/next/by/this/na/no/até/próxima), next week/próxima semana/semana
 * que vem (next Monday), in N days/daqui a N dias/em N dias, dd/mm[/yyyy] and
 * yyyy-mm-dd. A weekday means its next occurrence after today (today's own
 * weekday → a week from today). Only the first date found is used.
 *
 * #project and @person match the longest known name (full name, a
 * sub-project's own name or its parent's, or a person's first name), case- and
 * accent-insensitive; spaces may be typed as nothing, "-" or "_". An
 * unknown or ambiguous tag stays in the title and is reported.
 * A text that starts with @person is a follow-up (spec 2.1b).
 */

import { addDaysTo } from "./follow-ups"

export interface ParseContext {
  /** The user's calendar day, "YYYY-MM-DD". */
  today: string
  projects: { id: string; name: string }[]
  people: { id: string; name: string }[]
}

export interface ParsedQuickTask {
  title: string
  kind: "task" | "followup"
  /** The day found in the text: scheduled day for a task, the person's deadline for a follow-up. */
  date: string | null
  dateText: string | null
  projects: { id: string; name: string }[]
  people: { id: string; name: string }[]
  assignee: { id: string; name: string } | null
  /** Tags that matched nothing (or more than one thing), as typed. */
  unmatched: string[]
}

const L = "\\p{L}\\p{N}"
const before = `(?<![${L}])`
const after = `(?![${L}])`

/** Lowercase, no accents, one output UTF-16 unit per input unit (keeps offsets). */
function fold(s: string): string {
  return s.split("").map((c) => c.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().charAt(0) || c).join("")
}

const WEEKDAYS: [RegExp, number][] = [
  [/^(?:sunday|domingo)$/, 0],
  [/^(?:monday|segunda(?:-feira)?)$/, 1],
  [/^(?:tuesday|terca(?:-feira)?)$/, 2],
  [/^(?:wednesday|quarta(?:-feira)?)$/, 3],
  [/^(?:thursday|quinta(?:-feira)?)$/, 4],
  [/^(?:friday|sexta(?:-feira)?)$/, 5],
  [/^(?:saturday|sabado)$/, 6],
]
const WEEKDAY_WORDS = "sunday|monday|tuesday|wednesday|thursday|friday|saturday|domingo|segunda(?:-feira)?|terca(?:-feira)?|quarta(?:-feira)?|quinta(?:-feira)?|sexta(?:-feira)?|sabado"
const PREFIX = "(?:(?:on|next|by|this|until|na|no|ate|proxima|proximo|nesta|neste)\\s+)?"

function weekdayOf(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay()
}

function nextWeekday(today: string, target: number): string {
  const diff = (target - weekdayOf(today) + 7) % 7 || 7
  return addDaysTo(today, diff)
}

type DateRule = { re: RegExp; resolve: (m: RegExpExecArray, today: string) => string | null }

// Patterns run on the folded text (lowercase, no accents).
const DATE_RULES: DateRule[] = [
  { re: new RegExp(`${before}(?:day after tomorrow|depois de amanha)${after}`, "u"), resolve: (_m, t) => addDaysTo(t, 2) },
  { re: new RegExp(`${before}(?:today|hoje)${after}`, "u"), resolve: (_m, t) => t },
  { re: new RegExp(`${before}(?:tomorrow|amanha)${after}`, "u"), resolve: (_m, t) => addDaysTo(t, 1) },
  { re: new RegExp(`${before}(?:next week|(?:na )?proxima semana|(?:na )?semana que vem)${after}`, "u"), resolve: (_m, t) => nextWeekday(t, 1) },
  { re: new RegExp(`${before}(?:in (\\d{1,3}) days?|(?:daqui a|em) (\\d{1,3}) dias?)${after}`, "u"), resolve: (m, t) => addDaysTo(t, Number(m[1] ?? m[2])) },
  {
    re: new RegExp(`${before}${PREFIX}(${WEEKDAY_WORDS})${after}`, "u"),
    resolve: (m, t) => {
      const hit = WEEKDAYS.find(([re]) => re.test(m[1]))
      return hit ? nextWeekday(t, hit[1]) : null
    },
  },
  {
    re: new RegExp(`${before}(\\d{4})-(\\d{2})-(\\d{2})${after}`, "u"),
    resolve: (m) => validDay(Number(m[1]), Number(m[2]), Number(m[3])),
  },
  {
    re: new RegExp(`${before}(?:(?:on|by|until|em|ate|dia)\\s+)?(\\d{1,2})/(\\d{1,2})(?:/(\\d{2,4}))?${after}`, "u"),
    resolve: (m, t) => {
      const d = Number(m[1]), mo = Number(m[2])
      if (m[3]) {
        const y = Number(m[3].length === 2 ? `20${m[3]}` : m[3])
        return validDay(y, mo, d)
      }
      const year = Number(t.slice(0, 4))
      const day = validDay(year, mo, d)
      if (!day) return null
      return day < t ? validDay(year + 1, mo, d) : day
    },
  },
]

function validDay(y: number, mo: number, d: number): string | null {
  const date = new Date(Date.UTC(y, mo - 1, d))
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null
  return date.toISOString().slice(0, 10)
}

/** Name variants a tag may be typed as, folded: "Cecília Lima" → "cecilia lima", "cecilialima", "cecilia-lima"… */
function variants(name: string): string[] {
  const f = fold(name.trim())
  return [...new Set([f, f.replace(/\s+/g, ""), f.replace(/\s+/g, "-"), f.replace(/\s+/g, "_")])].filter(Boolean)
}

type Candidate = { id: string; name: string; keys: string[] }

/** Longest candidate whose key starts the folded text right after the tag sign. */
function matchTag(rest: string, candidates: Candidate[]): { hit: Candidate | null; length: number; ambiguous: boolean } {
  let best: { c: Candidate; len: number }[] = []
  for (const c of candidates) {
    for (const k of c.keys) {
      if (!rest.startsWith(k)) continue
      const next = rest.charAt(k.length)
      if (next && /[\p{L}\p{N}]/u.test(next)) continue
      if (!best.length || k.length > best[0].len) best = [{ c, len: k.length }]
      else if (k.length === best[0].len && !best.some((b) => b.c.id === c.id)) best.push({ c, len: k.length })
    }
  }
  if (!best.length) return { hit: null, length: 0, ambiguous: false }
  if (best.length > 1) return { hit: null, length: best[0].len, ambiguous: true }
  return { hit: best[0].c, length: best[0].len, ambiguous: false }
}

function projectCandidates(projects: ParseContext["projects"]): Candidate[] {
  return projects.map((p) => {
    // "Parent › Child": the child's own name works too, and so does the
    // parent's when it has only that one sub-project (otherwise: ambiguous).
    const parts = p.name.split("›").map((x) => x.trim())
    const child = parts[parts.length - 1]
    const keys = [...variants(p.name), ...variants(p.name.replace(/\s*›\s*/g, " ")), ...variants(child)]
    if (parts.length > 1) keys.push(...variants(parts[0]))
    return { id: p.id, name: p.name, keys: [...new Set(keys)] }
  })
}

function personCandidates(people: ParseContext["people"]): Candidate[] {
  return people.map((p) => {
    const parts = p.name.trim().split(/\s+/)
    const keys = [...variants(p.name), ...variants(parts[0] ?? "")]
    if (parts.length > 2) keys.push(...variants(`${parts[0]} ${parts[parts.length - 1]}`))
    return { id: p.id, name: p.name, keys: [...new Set(keys)] }
  })
}

export function parseQuickTask(text: string, ctx: ParseContext): ParsedQuickTask {
  // Spans to cut out of the title: [start, end).
  const cuts: [number, number][] = []
  const folded = fold(text)
  const out: ParsedQuickTask = { title: "", kind: "task", date: null, dateText: null, projects: [], people: [], assignee: null, unmatched: [] }

  // Tags first, so a date word inside a name (#Friday-Club) isn't read as a date.
  const projects = projectCandidates(ctx.projects)
  const people = personCandidates(ctx.people)
  const firstChar = text.search(/\S/)
  const tagRe = /(?<![\p{L}\p{N}])([#@])(?=[\p{L}\p{N}])/gu
  let m: RegExpExecArray | null
  while ((m = tagRe.exec(text))) {
    const sign = m[1]
    const start = m.index
    const rest = folded.slice(start + 1)
    const { hit, length, ambiguous } = matchTag(rest, sign === "#" ? projects : people)
    if (!hit) {
      const word = /^[\p{L}\p{N}_-]+/u.exec(text.slice(start + 1))?.[0] ?? ""
      out.unmatched.push(`${sign}${ambiguous ? text.slice(start + 1, start + 1 + length) : word}`)
      continue
    }
    cuts.push([start, start + 1 + length])
    tagRe.lastIndex = start + 1 + length
    if (sign === "#") {
      if (!out.projects.some((p) => p.id === hit.id)) out.projects.push({ id: hit.id, name: hit.name })
    } else if (start === firstChar && !out.assignee) {
      out.assignee = { id: hit.id, name: hit.name }
      out.kind = "followup"
    } else if (!out.people.some((p) => p.id === hit.id) && out.assignee?.id !== hit.id) {
      out.people.push({ id: hit.id, name: hit.name })
    }
  }

  // Date: the first expression outside the tags.
  const masked = folded.split("").map((c, i) => (cuts.some(([a, b]) => i >= a && i < b) ? " " : c)).join("")
  let earliest: { index: number; length: number; day: string } | null = null
  for (const rule of DATE_RULES) {
    const r = new RegExp(rule.re.source, "gu")
    let dm: RegExpExecArray | null
    while ((dm = r.exec(masked))) {
      const day = rule.resolve(dm, ctx.today)
      if (day && (!earliest || dm.index < earliest.index)) earliest = { index: dm.index, length: dm[0].length, day }
      if (day) break
    }
  }
  if (earliest) {
    out.date = earliest.day
    out.dateText = text.slice(earliest.index, earliest.index + earliest.length)
    cuts.push([earliest.index, earliest.index + earliest.length])
  }

  let title = ""
  for (let i = 0; i < text.length; i++) if (!cuts.some(([a, b]) => i >= a && i < b)) title += text[i]
  out.title = title.replace(/[ \t]+/g, " ").replace(/\s+([,.;:!?])/g, "$1").replace(/^[\s,;:-]+|[\s,;:-]+$/g, "").trim()
  return out
}
