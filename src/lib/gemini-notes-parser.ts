/**
 * gemini-notes-parser.ts
 * Parses the Google Meet "Anotações do Gemini" documents, as exported from
 * Drive in markdown. Pure functions only — no I/O — so the parser can be
 * checked directly against real exports.
 *
 * What a document looks like (pt-BR, as Meet writes it):
 *   # **📝 Observações**
 *   ## **<event title>**
 *   convidado [Name](mailto:…) …            (not always present)
 *   Anexos [<event>](https://calendar.google.com/calendar/event?eid=…)   (only when there is an event)
 *   ### **Resumo** / ### **Próximas etapas** / ### **Detalhes**
 *   # **📖 Transcrição**                    (separate tab, only when transcription was on)
 *   ### **00:00:15**
 *   **Speaker:** text
 */

export interface NextStep {
  owner: string | null
  title: string
  text: string | null
}

export interface ParsedTitle {
  /** Null for meetings with no calendar event ("Reunião iniciada às …"). */
  eventTitle: string | null
  /** The meeting start as a UTC instant, when the time zone is known. */
  meetingAt: Date | null
  /** Wall-clock date and time of the meeting, as written in the title. */
  date: string | null
  time: string | null
}

export interface ParsedGeminiNotes {
  calendarEventId: string | null
  summary: string | null
  nextSteps: NextStep[]
  details: string | null
  transcript: string | null
  durationLabel: string | null
  emails: string[]
  speakers: string[]
}

const DOC_SUFFIX = /\s-\s(Anotações do Gemini|Notes by Gemini)\s*$/i
const AD_HOC = /^(Reunião iniciada às|Meeting started at)\s/i
// "2026/09/16 15:00 WEST"; older documents use "2025 04 23 1454 WEST".
const STAMP = /(\d{4})[/ ](\d{2})[/ ](\d{2}) (\d{2}):?(\d{2})(?: ([A-Z]{2,5}))?/

// Abbreviations Meet puts in the title. Unknown ones leave meetingAt empty
// rather than guessing an offset.
const TZ_OFFSET_MIN: Record<string, number> = {
  UTC: 0, GMT: 0, WET: 0, WEST: 60, BST: 60, CET: 60, CEST: 120, EET: 120, EEST: 180,
  BRT: -180, EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420,
}

export function isGeminiNotesTitle(name: string): boolean {
  return DOC_SUFFIX.test(name)
}

export function parseTitle(name: string): ParsedTitle {
  const base = name.replace(DOC_SUFFIX, "").trim()
  const stamp = base.match(STAMP)

  let eventTitle: string | null = null
  if (!AD_HOC.test(base)) {
    // "<event title> - 2026/09/16 15:00 WEST"; the title itself may contain " - ".
    const cut = stamp?.index !== undefined ? base.lastIndexOf(" - ", stamp.index) : -1
    eventTitle = (cut > 0 ? base.slice(0, cut) : base).trim() || null
  }

  if (!stamp) return { eventTitle, meetingAt: null, date: null, time: null }
  const [, y, mo, d, h, mi, tz] = stamp
  const offset = tz !== undefined && tz in TZ_OFFSET_MIN ? TZ_OFFSET_MIN[tz] : null
  const meetingAt =
    offset === null ? null : new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi) - offset * 60_000)
  return { eventTitle, meetingAt, date: `${y}-${mo}-${d}`, time: `${h}:${mi}` }
}

const unescapeMd = (s: string) => s.replace(/\\([\\`*_{}\[\]()#+\-.!<>|~])/g, "$1")
const stripBold = (s: string) => s.replace(/\*\*/g, "").trim()
// "([00:12:00](#00:12:00))" links only work inside Google Docs; keep the time.
const stripAnchors = (s: string) =>
  s.replace(/\(\[([^\]]+)\]\(#[^)]*\)\)/g, "($1)").replace(/\[([^\]]+)\]\(#[^)]*\)/g, "$1")
const sectionKey = (s: string) =>
  stripBold(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()

const NOT_GENERATED = /n[aã]o (foi|foram) gerad|(was|were)(n't| not) generated/i
// Gemini's feedback footer, appended after the last section.
const FOOTER = /^\*+\s*(Revise as anota|Review Gemini|Como est[aá] a qualidade|How (is|was) the quality)/i
const TRANSCRIPT_TAB = /^#\s+\*{0,2}\s*(?:📖\s*)?(Transcrição|Transcript)\s*\*{0,2}\s*$/mu

function tidy(text: string): string | null {
  const lines = text.split("\n")
  const footerAt = lines.findIndex((l) => FOOTER.test(l.trim()))
  const kept = (footerAt >= 0 ? lines.slice(0, footerAt) : lines).map((l) => l.replace(/\s+$/, ""))
  const out = stripAnchors(unescapeMd(kept.join("\n"))).replace(/\n{3,}/g, "\n\n").trim()
  if (!out || NOT_GENERATED.test(out)) return null
  return out
}

function splitSections(md: string): Map<string, string> {
  const out = new Map<string, string>()
  let current: string | null = null
  let buf: string[] = []
  const flush = () => {
    if (current !== null) out.set(current, buf.join("\n"))
  }
  for (const line of md.split("\n")) {
    const heading = line.match(/^###\s+(.+?)\s*(\{#[^}]*\})?\s*$/)
    if (heading) {
      flush()
      current = sectionKey(heading[1])
      buf = []
    } else if (current !== null) {
      buf.push(line)
    }
  }
  flush()
  return out
}

function pick(sections: Map<string, string>, keys: string[]): string | undefined {
  for (const [name, body] of sections) {
    if (keys.some((k) => name === k || name.startsWith(k))) return body
  }
  return undefined
}

function parseNextSteps(body: string | undefined): NextStep[] {
  if (!body) return []
  const steps: NextStep[] = []
  for (const raw of unescapeMd(body).split("\n")) {
    const item = raw.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?(.+)$/)
    if (!item) continue
    let rest = item[1].trim()
    let owner: string | null = null
    const ownerMatch = rest.match(/^\[([^\]]+)\]\s*(.*)$/)
    if (ownerMatch) {
      owner = stripBold(ownerMatch[1]) || null
      rest = ownerMatch[2]
    }
    rest = stripAnchors(stripBold(rest))
    if (!rest || FOOTER.test(rest)) continue
    const colon = rest.indexOf(": ")
    if (colon > 0 && colon <= 120) {
      steps.push({ owner, title: rest.slice(0, colon).trim(), text: rest.slice(colon + 2).trim() || null })
    } else {
      steps.push({ owner, title: rest.replace(/\.$/, ""), text: null })
    }
  }
  return steps
}

function decodeEventId(md: string): string | null {
  const m = md.match(/calendar\.google\.com\/calendar\/event\?(?:[^)\s]*&)?eid=([A-Za-z0-9_%-]+)/)
  if (!m) return null
  try {
    const decoded = Buffer.from(decodeURIComponent(m[1]), "base64url").toString("utf8")
    // "<eventId>[_<instance>] <calendar owner email>"
    const id = decoded.split(" ")[0]?.trim()
    return id && /^[A-Za-z0-9_]+$/.test(id) ? id : null
  } catch {
    return null
  }
}

export function parseGeminiNotes(markdown: string): ParsedGeminiNotes {
  const tab = markdown.match(TRANSCRIPT_TAB)
  const notesPart = tab?.index !== undefined ? markdown.slice(0, tab.index) : markdown
  const transcriptPart = tab?.index !== undefined ? markdown.slice(tab.index + tab[0].length) : ""

  const header = notesPart.split(/^###\s/m, 1)[0]
  const sections = splitSections(notesPart)

  const summaryRaw = pick(sections, ["resumo", "summary"])
  const nextRaw = pick(sections, ["proximas etapas", "next steps", "suggested next steps"])
  const detailsRaw = pick(sections, ["detalhes", "details"])

  let transcript: string | null = null
  let durationLabel: string | null = null
  let speakers: string[] = []
  if (transcriptPart.trim()) {
    const cleaned = unescapeMd(
      transcriptPart
        .split("\n")
        .filter((l) => !/^##\s/.test(l)) // "## <title> - Transcrição"
        .join("\n")
        .replace(/\s*\{#[^}]*\}/g, ""),
    )
      .replace(/\n{3,}/g, "\n\n")
      .trim()
    transcript = cleaned || null
    durationLabel = cleaned.match(/(?:encerrada após|ended after)\s*([\d:]{5,8})/i)?.[1] ?? null
    speakers = [...new Set([...cleaned.matchAll(/^\*\*([^*:\n]{2,60}):\*\*/gm)].map((m) => m[1].trim()))]
  }

  const emails = [
    ...new Set(
      [...unescapeMd(header).matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map((m) => m[0].toLowerCase()),
    ),
  ]

  return {
    calendarEventId: decodeEventId(notesPart),
    summary: summaryRaw === undefined ? null : tidy(summaryRaw),
    nextSteps: parseNextSteps(nextRaw),
    details: detailsRaw === undefined ? null : tidy(detailsRaw),
    transcript,
    durationLabel,
    emails,
    speakers,
  }
}
