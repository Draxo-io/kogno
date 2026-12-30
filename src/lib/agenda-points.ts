/**
 * agenda-points.ts
 * The points of a meeting agenda (NOT-22): the top-level items of the lists
 * in its Markdown body. Shared by the Meetings tab ("Agenda · 3 points"), the
 * "From the last meeting, still open" suggestions and the MCP's
 * add_agenda_items. Pure module: no database, safe for client code.
 */

export interface AgendaPoint {
  /** The item's Markdown, without the list marker or checkbox. */
  text: string
  /** Checked (`- [x]`) or struck through (`~~…~~`): closed in that meeting. */
  done: boolean
}

const NUMBERED = /^ {0,1}(\d+)[.)]\s+(.*)$/
const TASK = /^ {0,1}[-*+]\s+\[( |x|X)\]\s*(.*)$/
const BULLET = /^ {0,1}[-*+]\s+(.*)$/
/** The attendee list calendar notes start with (calendar-notes.ts): not points. */
const ATTENDEES = /^(#{1,6}\s*)?\**(attendees|participants)\**:?\s*$/i

/** The top-level list items of an agenda body, in order. */
export function agendaPoints(md: string | null | undefined): AgendaPoint[] {
  if (!md) return []
  const out: AgendaPoint[] = []
  let inAttendees = false
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, "")
    if (!line.trim()) continue
    const task = line.match(TASK)
    const numbered = task ? null : line.match(NUMBERED)
    const bullet = task || numbered ? null : line.match(BULLET)
    if (!task && !numbered && !bullet) {
      // Indented lines continue an item; any other text starts a new block.
      if (/^\s{2,}/.test(raw)) continue
      inAttendees = ATTENDEES.test(line.trim())
      continue
    }
    if (inAttendees) continue
    const body = (task ? task[2] : numbered ? numbered[2] : bullet![1]).trim()
    if (!body) continue
    const struck = /^~~.+~~$/.test(body)
    out.push({ text: struck ? body.slice(2, -2).trim() : body, done: (!!task && task[1].toLowerCase() === "x") || struck })
  }
  return out
}

/** How many points an agenda has ("Agenda · 3 points"). */
export function countAgendaPoints(md: string | null | undefined): number {
  return agendaPoints(md).length
}

const key = (s: string) =>
  plainPoint(s).normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

/**
 * The points of the previous agenda / minutes still open: not checked, not
 * struck, and not already in the current agenda.
 */
export function openAgendaPoints(previousMd: string | null | undefined, currentMd?: string | null): string[] {
  const have = new Set(agendaPoints(currentMd).map((p) => key(p.text)))
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of agendaPoints(previousMd)) {
    const k = key(p.text)
    if (p.done || !k || have.has(k) || seen.has(k)) continue
    seen.add(k)
    out.push(p.text)
  }
  return out
}

/** A point as plain text for display: mentions as "@Name", no emphasis marks. */
export function plainPoint(text: string): string {
  return text
    .replace(/@\[([^\]]+)\]\(person:[^)]+\)/g, "@$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/(\*\*|__|==|\+\+|~~)/g, "")
    .trim()
}

/**
 * Appends points to an agenda body, continuing its numbered list when it has
 * one (same output as the MCP's add_agenda_items has always produced).
 */
export function appendAgendaPoints(md: string | null | undefined, items: string[]): string {
  const existing = md ?? ""
  const clean = items.map((it) => it.trim()).filter(Boolean)
  if (clean.length === 0) return existing
  const lastNumber = [...existing.matchAll(/^(\d+)\.\s/gm)].map((m) => Number(m[1])).pop() ?? 0
  const added = clean.map((it, i) => `${lastNumber + i + 1}. ${it}`).join("\n")
  return existing.trim() ? `${existing.trimEnd()}\n${lastNumber > 0 ? "" : "\n"}${added}` : added
}
