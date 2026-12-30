/**
 * Milestones (TML-01 / TML-02) — the pure rules, shared by the service, the
 * MCP handlers and the UI (client-safe: no Prisma, no Node APIs).
 *
 * - Fuzzy dates with a precision ("2024-03", "march 2024", "15/03/2024",
 *   "today"): DAY · MONTH · YEAR, stored as midnight UTC of the first day.
 * - The one-line quick add: "Started Metformin 10 mg — Mar 2024" → kind,
 *   line, dose, date, category.
 * - Category inference, line summaries ("since when do I take X and in what
 *   doses"), the seven-year blocks and the confirmation sentence.
 * - The "Save as milestone?" heuristic for a note (prescription, lease,
 *   contract, appointment, move).
 */

export const MILESTONE_CATEGORIES = ["HEALTH", "HOME", "FAMILY", "WORK", "RELATIONSHIPS", "OTHER"] as const
export type MilestoneCategory = (typeof MILESTONE_CATEGORIES)[number]
export const MILESTONE_KINDS = ["START", "CHANGE", "END", "SINGLE"] as const
export type MilestoneKind = (typeof MILESTONE_KINDS)[number]
export const DATE_PRECISIONS = ["DAY", "MONTH", "YEAR"] as const
export type DatePrecision = (typeof DATE_PRECISIONS)[number]
export const LINE_KINDS = ["MEDICATION", "CONDITION", "OTHER"] as const
export type LineKind = (typeof LINE_KINDS)[number]
export const EVIDENCE_TYPES = ["NOTE", "DRIVE", "EMAIL", "URL"] as const
export type EvidenceType = (typeof EVIDENCE_TYPES)[number]

export const CATEGORY_LABEL: Record<MilestoneCategory, string> = {
  HEALTH: "Health", HOME: "Home", FAMILY: "Family", WORK: "Work", RELATIONSHIPS: "Relationships", OTHER: "Other",
}
export const KIND_LABEL: Record<MilestoneKind, string> = { START: "Start", CHANGE: "Change", END: "End", SINGLE: "Event" }

/** Health is always restricted (UNI-06): never sent to a cloud model, MCP only when asked. */
export const RESTRICTED_CATEGORIES: readonly MilestoneCategory[] = ["HEALTH"]

/** Case-insensitive match of a category / kind / … name ("health", "Health"); undefined otherwise. */
export function pickEnum<T extends readonly string[]>(list: T, v: unknown): T[number] | undefined {
  if (typeof v !== "string") return undefined
  const up = v.trim().toUpperCase().replace(/[\s-]+/g, "_")
  const alias: Record<string, string> = { RELATIONSHIP: "RELATIONSHIPS", EVENT: "SINGLE", ONE_OFF: "SINGLE", MEDICINE: "MEDICATION", DRUG: "MEDICATION", GMAIL: "EMAIL", LINK: "URL" }
  const key = alias[up] ?? up
  return (list as readonly string[]).includes(key) ? (key as T[number]) : undefined
}

// ─── Text helpers ─────────────────────────────────────────

/** Lower case, accents removed, NFC — for keyword matching only. */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().normalize("NFC")
}

/** Key to compare line titles ("Metformin" = "metformin "). */
export function lineKey(s: string): string {
  return fold(s).replace(/\s+/g, " ").trim()
}

// ─── Dates ────────────────────────────────────────────────

export interface FuzzyDate { date: string; precision: DatePrecision }

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6,
  july: 7, jul: 7, august: 8, aug: 8, september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
  // Portuguese (voice): janeiro … dezembro
  janeiro: 1, fevereiro: 2, fev: 2, marco: 3, abril: 4, abr: 4, maio: 5, mai: 5, junho: 6, julho: 7,
  agosto: 8, ago: 8, setembro: 9, set: 9, outubro: 10, out: 10, novembro: 11, dezembro: 12, dez: 12,
}
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
const MONTH_SHORT = MONTH_NAMES.map((m) => m.slice(0, 3))
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|")

const pad = (n: number) => String(n).padStart(2, "0")

function validDay(y: number, m: number, d: number): boolean {
  const dt = new Date(Date.UTC(y, m - 1, d))
  return y >= 1900 && y <= 2200 && dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function make(y: number, m: number, d: number, precision: DatePrecision): FuzzyDate | null {
  if (!validDay(y, m, d)) return null
  return { date: `${y}-${pad(m)}-${pad(d)}`, precision }
}

function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * A date the way people say it, as the whole input. `today` is the user's
 * calendar day (YYYY-MM-DD). A month without a year is the latest one not in
 * the future. Null when it is not a date.
 */
export function parseFuzzyDate(input: string, today: string): FuzzyDate | null {
  const s = fold(input).replace(/[.,]/g, " ").replace(/\s+/g, " ").trim().replace(/^(on|in|since|from|em|desde|de|a|no|na)\s+/, "")
  if (!s) return null
  const [ty, tm] = today.split("-").map(Number)
  if (s === "today" || s === "hoje" || s === "now" || s === "agora") return { date: today, precision: "DAY" }
  if (s === "yesterday" || s === "ontem") return { date: shiftDay(today, -1), precision: "DAY" }
  if (s === "this month" || s === "este mes") return make(ty, tm, 1, "MONTH")
  if (s === "last month" || s === "mes passado") return tm === 1 ? make(ty - 1, 12, 1, "MONTH") : make(ty, tm - 1, 1, "MONTH")
  if (s === "this year" || s === "este ano") return make(ty, 1, 1, "YEAR")
  if (s === "last year" || s === "ano passado") return make(ty - 1, 1, 1, "YEAR")

  let m: RegExpExecArray | null
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:t.*)?$/.exec(s))) return make(+m[1], +m[2], +m[3], "DAY")
  if ((m = /^(\d{4})-(\d{1,2})$/.exec(s))) return make(+m[1], +m[2], 1, "MONTH")
  if ((m = /^(\d{4})$/.exec(s))) return make(+m[1], 1, 1, "YEAR")
  // European order (the user is in Portugal): 15/03/2024, 15-03-2024
  if ((m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s))) return make(+m[3], +m[2], +m[1], "DAY")
  if ((m = /^(\d{1,2})[/-](\d{4})$/.exec(s))) return make(+m[2], +m[1], 1, "MONTH")
  // 15 march 2024 · 15 de marco de 2024
  if ((m = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? (?:de |of )?(${MONTH_RE})(?: de)? (\\d{4})$`).exec(s))) return make(+m[3], MONTHS[m[2]], +m[1], "DAY")
  // march 15 2024
  if ((m = new RegExp(`^(${MONTH_RE}) (\\d{1,2})(?:st|nd|rd|th)? (\\d{4})$`).exec(s))) return make(+m[3], MONTHS[m[1]], +m[2], "DAY")
  // march 2024 · marco de 2024
  if ((m = new RegExp(`^(${MONTH_RE})(?: de| of)? (\\d{4})$`).exec(s))) return make(+m[2], MONTHS[m[1]], 1, "MONTH")
  // march (latest one not in the future)
  if ((m = new RegExp(`^(${MONTH_RE})$`).exec(s))) {
    const mo = MONTHS[m[1]]
    return make(mo > tm ? ty - 1 : ty, mo, 1, "MONTH")
  }
  return null
}

/** Patterns that find a date inside a sentence, most specific first. */
const DATE_IN_TEXT: RegExp[] = [
  /\b\d{4}-\d{1,2}-\d{1,2}\b/,
  /\b\d{1,2}[/-]\d{1,2}[/-]\d{4}\b/,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)? (?:de |of )?(?:${MONTH_RE})\\.?(?: de)?,? \\d{4}\\b`),
  new RegExp(`\\b(?:${MONTH_RE})\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4}\\b`),
  new RegExp(`\\b(?:${MONTH_RE})\\.?(?: de| of)?,? \\d{4}\\b`),
  /\b\d{4}-\d{1,2}\b/,
  /\b\d{1,2}[/-]\d{4}\b/,
  /\b(?:today|yesterday|hoje|ontem|this month|last month|last year|this year)\b/,
  /\b(?:in|since|desde|em) \d{4}\b/,
  // a bare year at the end: "Diagnosed with hypertension 2019"
  /\b(?:19|20)\d{2}$/,
]

/**
 * Finds a date in free text. Returns it with the text left once the date
 * (and its "in" / "since" / dash separator) is cut out.
 */
export function extractDate(input: string, today: string): (FuzzyDate & { rest: string }) | null {
  const text = input.normalize("NFC")
  const folded = fold(text)
  for (const re of DATE_IN_TEXT) {
    const m = re.exec(folded)
    if (!m) continue
    const parsed = parseFuzzyDate(m[0].replace(/^(in|since|desde|em) /, ""), today)
    if (!parsed) continue
    // fold() keeps the length for Latin text, so the indexes map back.
    let start = m.index
    const end = m.index + m[0].length
    const before = folded.slice(0, start)
    const prep = /(?:\s*[—–-]\s*|\s*,\s*|\s+(?:on|in|since|from|em|desde|no|na|a)\s+)$/.exec(before)
    if (prep) start -= prep[0].length
    const rest = (text.slice(0, start) + text.slice(end)).replace(/\s+/g, " ").replace(/\s*[—–-]\s*$/, "").trim()
    return { ...parsed, rest }
  }
  return null
}

/** "15 Mar 2024" · "Mar 2024" · "2024". */
export function formatMilestoneDate(date: string | Date, precision: DatePrecision, style: "short" | "long" = "short"): string {
  const iso = typeof date === "string" ? date : date.toISOString()
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number)
  const month = style === "long" ? MONTH_NAMES[m - 1] : MONTH_SHORT[m - 1]
  if (precision === "YEAR") return String(y)
  if (precision === "MONTH") return `${month} ${y}`
  return `${d} ${month} ${y}`
}

/** The stored instant (midnight UTC) of a fuzzy date. */
export function fuzzyToDate(f: FuzzyDate): Date {
  return new Date(`${f.date}T00:00:00.000Z`)
}

// ─── Doses, categories, kinds ─────────────────────────────

const DOSE_UNIT = "mg|mcg|µg|ug|g|ml|iu|ui|units?|unidades|gotas|drops|comprimidos?|tablets?|pills?"
const ONE_DOSE = `(\\d+(?:[.,]\\d+)?)\\s?(${DOSE_UNIT})\\b`
const DOSE_JOIN = "\\s*(?:\\+|&|/|\\band\\b|\\bplus\\b|\\bmais\\b|\\be\\b)\\s*"
const DOSE_RE = new RegExp(ONE_DOSE, "i")
/** One dose or several joined ("10 mg + 16 mg", "5 mg and 2.5 mg"). */
const COMBINED_DOSE = `${ONE_DOSE}(?:${DOSE_JOIN}${ONE_DOSE})*`
const COMBINED_DOSE_RE = new RegExp(COMBINED_DOSE, "i")

function formatOneDose(amount: string, unit: string): string {
  return `${amount.replace(",", ".")} ${unit.toLowerCase().replace("ug", "mcg").replace("µg", "mcg")}`
}

/**
 * The dose said in a text, tidied ("2,5mg" → "2.5 mg"). A combined dose is
 * kept whole, with its joining words: "10 mg + 16 mg" stays "10 mg + 16 mg".
 */
export function parseDose(text: string): string | null {
  const m = COMBINED_DOSE_RE.exec(text)
  if (!m) return null
  const span = m[0]
  const one = new RegExp(ONE_DOSE, "gi")
  let out = ""
  let last = 0
  for (const d of span.matchAll(one)) {
    if (d.index! > last) out += ` ${span.slice(last, d.index).trim()} `
    out += formatOneDose(d[1], d[2])
    last = d.index! + d[0].length
  }
  return out.replace(/\s+/g, " ").trim()
}

/**
 * A dose typed in its own field: tidied when it is only doses, else kept
 * verbatim ("10 mg morning + 16 mg night" is not cut down to "10 mg").
 */
export function normalizeDose(input: string): string | null {
  const t = input.replace(/\s+/g, " ").trim()
  if (!t) return null
  return new RegExp(`^${COMBINED_DOSE}$`, "i").test(t) ? parseDose(t) : t
}

const CATEGORY_WORDS: [MilestoneCategory, RegExp][] = [
  ["HEALTH", /\b(mg|mcg|dose|doses|dosage|medication|medicine|pill|tablet|prescri\w*|receita|medicament\w*|comprimido\w*|diagnos\w*|doctor|medico|consulta|appointment|surgery|cirurgia|therapy|terapia|therapist|psiquiatra|psychiatrist|hospital|exam|exame|analises|blood|pressure|tensao|cholesterol|colesterol|depression|depressao|anxiety|ansiedade|hypertension|hipertensao|vaccine|vacina|sertral\w*|metformin\w*|escitalopram|fluoxetin\w*|statin\w*|estatin\w*|allergy|alergia)\b/],
  ["HOME", /\b(moved|move|moving|mudei|mudanca|mudamos|lease|arrendamento|renda|rent|rented|apartment|apartamento|flat|house|casa|home|address|morada|mortgage|hipoteca|landlord|senhorio|tenancy)\b/],
  ["RELATIONSHIPS", /\b(married|marriage|wedding|casamento|casei|divorce|divorcio|divorciei|separation|separacao|separei|separated|engaged|noivado|girlfriend|boyfriend|namorad\w*|partner|breakup|broke up|dating)\b/],
  ["FAMILY", /\b(born|birth|nasceu|nascimento|baby|bebe|son|daughter|filho|filha|mother|father|mae|pai|grandmother|grandfather|avo|died|death|faleceu|morreu|funeral|family|familia|brother|sister|irmao|irma)\b/],
  ["WORK", /\b(job|work|hired|promotion|promoted|promocao|resigned|fired|despedi\w*|emprego|trabalho|empresa|company|startup|founded|fundei|career|carreira|client|cliente|employment|contrato de trabalho|retired|reforma)\b/],
]

/** The area a sentence is about, or null when no word gives it away. A dose always means Health. */
export function inferCategory(text: string): MilestoneCategory | null {
  if (DOSE_RE.test(text)) return "HEALTH"
  const t = fold(text)
  for (const [cat, re] of CATEGORY_WORDS) if (re.test(t)) return cat
  return null
}

const CONDITION_RE = /\b(diagnos\w*|condition|depression|depressao|anxiety|ansiedade|hypertension|hipertensao|high blood pressure|tensao alta|cholesterol|colesterol|diabetes|asthma|asma|allergy|alergia)\b/

export function inferLineKind(text: string, dose: string | null, category: MilestoneCategory | null): LineKind {
  if (dose) return "MEDICATION"
  if (category !== "HEALTH") return "OTHER"
  const t = fold(text)
  if (CONDITION_RE.test(t)) return "CONDITION"
  if (/\b(taking|tomar|medication|medicine|medicament\w*|pill|comprimido\w*)\b/.test(t)) return "MEDICATION"
  return "OTHER"
}

/** Leading verbs → kind. The captured remainder is what the line is about. */
const KIND_PATTERNS: [MilestoneKind, RegExp][] = [
  ["START", /^(?:i\s+)?(?:started|start|starting|began|begin|beginning|commenced|comecei|comecou|iniciei|inicio de|inicio)(?:\s+(?:taking|to take|on|a tomar|tomar|with|a))?\s+(.+)$/],
  ["START", /^(?:i\s+)?(?:diagnosed with|was diagnosed with|diagnosticad[oa] com|diagnostico de)\s+(.+)$/],
  ["START", /^(?:i\s+)?(?:moved|we moved|mudei(?: de casa)?|mudamos(?: de casa)?|mudanca)\s+(?:in)?to\s+(.+)$/],
  ["START", /^(?:i\s+)?(?:mudei(?: de casa)?|mudamos(?: de casa)?|mudanca)\s+para\s+(.+)$/],
  ["CHANGE", /^(?:i\s+)?(?:changed|increased|decreased|reduced|raised|lowered|switched|adjusted|upped|mudei|aumentei|reduzi|baixei|subi|ajustei)(?:\s+(?:the\s+)?(?:dose|dosage)\s+(?:of\s+)?|\s+(?:a\s+)?dose\s+(?:de|do|da)\s+)?\s*(.+)$/],
  ["END", /^(?:i\s+)?(?:stopped|stop|ended|quit|finished|left|moved out of|parei(?: de tomar| com| o| a)?|deixei(?: de tomar| o| a)?|terminei|acabei|sai de)\s+(?:taking\s+)?(.+)$/],
]

/** "X dose went to 20 mg" / "a dose de X passou para 20 mg" anywhere in the sentence. */
const CHANGE_ANYWHERE = /^(?:(?:the|a)\s+)?(?:dose\s+(?:of|de|do|da)\s+)?(.+?)\s+(?:dose\s+)?(?:(?:went|changed|increased|decreased|was reduced|was increased|passed|passou|mudou|subiu|baixou)\s+(?:up\s+|down\s+)?(?:to|para|a)|is now|e agora|esta agora em)\s+/

export interface QuickMilestone {
  title: string
  kind: MilestoneKind
  category: MilestoneCategory | null
  /** What the line is about ("Metformin"); null for a SINGLE milestone. */
  lineTitle: string | null
  lineKind: LineKind
  dose: string | null
  date: string
  precision: DatePrecision
  /** False when no date was said (then it is today). */
  dateFound: boolean
}

function cleanLineTitle(s: string): string {
  return s
    .replace(new RegExp(COMBINED_DOSE, "gi"), "")
    .replace(/\b(?:to|para|a|at|com|with|de)\s*$/i, "")
    .replace(/^(?:the|a|o|as|os|my|meu|minha)\s+/i, "")
    .replace(/\s+(?:dose|dosage)$/i, "")
    .replace(/[,;:—–-]+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim()
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/**
 * The one-line quick add (TML-01/02): "Started Metformin 10 mg — Mar 2024",
 * "Increased metformin to 20 mg in June 2024", "Moved to Lyon, March 2024",
 * "Sofia was born 12/05/2015". No date → today.
 */
export function parseQuickMilestone(text: string, today: string): QuickMilestone | null {
  const raw = text.normalize("NFC").replace(/\s+/g, " ").trim()
  if (!raw) return null
  const found = extractDate(raw, today)
  const body = (found ? found.rest : raw).replace(/^[\s,;:—–-]+|[\s,;:—–-]+$/g, "")
  if (!body) return null
  const dose = parseDose(body)
  const folded = fold(body)

  let kind: MilestoneKind = "SINGLE"
  let lineTitle: string | null = null
  for (const [k, re] of KIND_PATTERNS) {
    const m = re.exec(folded)
    if (m) {
      kind = k
      // Map the folded capture back onto the original text (same length).
      const start = folded.length - m[1].length
      lineTitle = cleanLineTitle(body.slice(start))
      break
    }
  }
  if (kind === "SINGLE") {
    const m = CHANGE_ANYWHERE.exec(folded)
    if (m && dose) {
      kind = "CHANGE"
      const start = m.index + m[0].indexOf(m[1])
      lineTitle = cleanLineTitle(body.slice(start, start + m[1].length))
    }
  }
  if (lineTitle !== null && !lineTitle) lineTitle = null
  if (kind !== "SINGLE" && !lineTitle) kind = "SINGLE"

  const category = inferCategory(body)
  return {
    title: cap(body),
    kind,
    category,
    lineTitle: lineTitle ? cap(lineTitle) : null,
    lineKind: inferLineKind(body, dose, category),
    dose,
    date: found?.date ?? today,
    precision: found?.precision ?? "DAY",
    dateFound: !!found,
  }
}

// ─── Lines ────────────────────────────────────────────────

export interface LinePoint {
  id: string
  kind: MilestoneKind
  date: string // YYYY-MM-DD
  precision: DatePrecision
  dose: string | null
  title: string
}

export interface LineSegment { start: LinePoint | null; end: LinePoint | null; changes: LinePoint[] }

const byDate = (a: LinePoint, b: LinePoint) => a.date.localeCompare(b.date) || order(a.kind) - order(b.kind)
const order = (k: MilestoneKind) => (k === "START" ? 0 : k === "CHANGE" ? 1 : k === "SINGLE" ? 2 : 3)

/**
 * A line's periods: START … CHANGEs … END, possibly several (stopped and
 * started again). Points before any START open a segment without a start.
 */
export function lineSegments(points: LinePoint[]): LineSegment[] {
  const sorted = [...points].sort(byDate)
  const out: LineSegment[] = []
  let cur: LineSegment | null = null
  for (const p of sorted) {
    if (p.kind === "START") {
      if (cur) out.push(cur)
      cur = { start: p, end: null, changes: [] }
    } else if (p.kind === "END") {
      if (!cur) cur = { start: null, end: null, changes: [] }
      cur.end = p
      out.push(cur)
      cur = null
    } else {
      if (!cur) cur = { start: null, end: null, changes: [] }
      cur.changes.push(p)
    }
  }
  if (cur) out.push(cur)
  return out
}

/** True while the line's last period has no end. */
export function lineIsOpen(points: LinePoint[]): boolean {
  const segs = lineSegments(points)
  return segs.length > 0 && segs[segs.length - 1].end === null
}

/** The dose history of a line: each dose with the date it began. */
export function doseHistory(points: LinePoint[]): { dose: string; date: string; precision: DatePrecision }[] {
  return [...points].sort(byDate).filter((p) => p.dose && p.kind !== "END").map((p) => ({ dose: p.dose!, date: p.date, precision: p.precision }))
}

/**
 * "Metformin: since March 2024; 10 mg from March 2024, 20 mg from June 2024."
 * Answers "since when do I take X and in what doses".
 */
export function lineSummary(title: string, points: LinePoint[], style: "short" | "long" = "long"): string {
  const segs = lineSegments(points)
  if (segs.length === 0) return `${title}: no dates yet.`
  const last = segs[segs.length - 1]
  const firstStart = segs.find((s) => s.start)?.start ?? null
  const fmt = (p: { date: string; precision: DatePrecision }) => formatMilestoneDate(p.date, p.precision, style)
  let span: string
  if (last.end) {
    const from = last.start ?? last.changes[0] ?? null
    span = from ? `from ${fmt(from)} to ${fmt(last.end)}` : `ended ${fmt(last.end)}`
  } else {
    const from = last.start ?? last.changes[0] ?? firstStart
    span = from ? `since ${fmt(from)}` : "ongoing"
  }
  const doses = doseHistory(points)
  const doseText = doses.length ? `; ${doses.map((d) => `${d.dose} from ${fmt(d)}`).join(", ")}` : ""
  const restarts = segs.length > 1 ? ` (${segs.length} periods)` : ""
  return `${title}: ${span}${restarts}${doseText}.`
}

// ─── Seven-year blocks ────────────────────────────────────

export interface Septennium {
  index: number // 0 = ages 0–7
  fromAge: number
  toAge: number
  start: string // YYYY-MM-DD (inclusive)
  end: string // YYYY-MM-DD (exclusive)
  current: boolean
}

function addYears(day: string, years: number): string {
  const [y, m, d] = day.split("-").map(Number)
  // 29 Feb + n years → 28 Feb when needed
  const target = new Date(Date.UTC(y + years, m - 1, Math.min(d, 28)))
  if (d > 28) {
    const probe = new Date(Date.UTC(y + years, m - 1, d))
    if (probe.getUTCMonth() === m - 1) return probe.toISOString().slice(0, 10)
  }
  return target.toISOString().slice(0, 10)
}

/** The seven-year blocks from the birth date up to (and including) the one `today` is in. */
export function septenniums(birthDate: string, today: string): Septennium[] {
  const out: Septennium[] = []
  for (let i = 0; i < 20; i++) {
    const start = addYears(birthDate, i * 7)
    if (start > today) break
    const end = addYears(birthDate, (i + 1) * 7)
    out.push({ index: i, fromAge: i * 7, toAge: (i + 1) * 7, start, end, current: today >= start && today < end })
  }
  return out
}

/** The block a day falls in (null before birth). */
export function septenniumOf(blocks: Septennium[], day: string): number | null {
  const b = blocks.find((s) => day >= s.start && day < s.end)
  return b ? b.index : null
}

// ─── Sensitivity ──────────────────────────────────────────

/** UNI-06: a milestone is restricted when it is about health or its project is effectively RESTRICTED. */
export function isRestrictedMilestone(m: { category: string; projectRestricted?: boolean }): boolean {
  return (RESTRICTED_CATEGORIES as readonly string[]).includes(m.category) || !!m.projectRestricted
}

// ─── Confirmation ─────────────────────────────────────────

const KIND_VERB: Record<MilestoneKind, string> = { START: "started", CHANGE: "changed", END: "ended", SINGLE: "" }

/**
 * One short spoken sentence of what was saved and where (VOZ-01):
 * "Saved in Milestones › Health: Metformin changed to 20 mg, June 2024."
 */
export function milestoneConfirmation(m: {
  title: string; kind: MilestoneKind; category: MilestoneCategory; lineTitle?: string | null
  dose?: string | null; date: string; precision: DatePrecision
}, verb = "Saved"): string {
  const when = formatMilestoneDate(m.date, m.precision, "long")
  const where = `Milestones › ${CATEGORY_LABEL[m.category]}`
  let what: string
  if (m.lineTitle && m.kind !== "SINGLE") {
    const dose = m.dose ? (m.kind === "CHANGE" ? ` to ${m.dose}` : ` at ${m.dose}`) : ""
    what = `${m.lineTitle} ${KIND_VERB[m.kind]}${dose}`
  } else {
    what = m.title.replace(/[.!]+$/, "")
  }
  return `${verb} in ${where}: ${what}, ${when}.`
}

// ─── "Save as milestone?" for a note (TML-02) ─────────────

const NOT_A_MEDICINE = new Set(["dose", "doses", "toma", "tomar", "take", "takes", "daily", "dia", "por", "each", "cada", "with", "com", "and", "then", "depois"])

export type SuggestionReason = "prescription" | "lease" | "contract" | "appointment" | "move"

export interface NoteMilestoneSuggestion {
  reason: SuggestionReason
  /** The one line the quick add would save, ready to edit. */
  text: string
  parsed: QuickMilestone
}

const REASONS: [SuggestionReason, RegExp][] = [
  ["prescription", /\b(prescription|prescribed|receita|receitad\w*|posologia|medication|medicacao|medicamento|toma diaria|\d+(?:[.,]\d+)?\s?mg)\b/],
  ["move", /\b(moved to|moving to|we moved|new address|nova morada|mudanca de casa|mudei de casa|mudamos de casa|mudei-me)\b/],
  ["lease", /\b(lease|tenancy|rental agreement|contrato de arrendamento|arrendamento|senhorio|landlord)\b/],
  ["contract", /\b(employment contract|job offer|contrato de trabalho|offer letter|new job|novo emprego|admissao)\b/],
  ["appointment", /\b(appointment|consulta|medical exam|exame medico|check-?up|analises clinicas)\b/],
]

/**
 * Whether a saved note looks like a life milestone, and the one line to
 * offer. A heuristic: never saves anything by itself.
 */
export function suggestFromNote(note: { title: string; body: string; date?: string | null }, today: string): NoteMilestoneSuggestion | null {
  const text = `${note.title}\n${note.body}`.slice(0, 5000)
  const t = fold(text)
  const hit = REASONS.find(([, re]) => re.test(t))
  if (!hit) return null
  const reason = hit[0]
  const day = note.date?.slice(0, 10) || today
  const found = extractDate(note.title, today) ?? extractDate(note.body.slice(0, 600), today)
  const when = found ? formatMilestoneDate(found.date, found.precision) : formatMilestoneDate(day, "DAY")
  const title = note.title.trim() || "Untitled"

  let line: string
  if (reason === "prescription") {
    const m = [...text.matchAll(/([A-Za-zÀ-ÿ][\wÀ-ÿ-]{2,})\s+(\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|ml|g|ui|iu))\b/g)]
      .find((x) => !NOT_A_MEDICINE.has(fold(x[1])))
    line = m ? `Started ${m[1]} ${parseDose(m[2]) ?? m[2]}` : `Prescription: ${title}`
  } else if (reason === "move") {
    const m = /(?:moved to|moving to|mudei(?:-me)?(?: de casa)? para|mudamos(?: de casa)? para)\s+([A-ZÀ-Ý][\wÀ-ÿ-]+(?:\s+(?:(?:de|da|do|dos|das)\s+)?[A-ZÀ-Ý][\wÀ-ÿ-]+)*)/.exec(text)
    line = m ? `Moved to ${m[1]}` : `Moved: ${title}`
  } else if (reason === "lease") {
    line = `Started lease: ${title}`
  } else if (reason === "contract") {
    line = `Started job: ${title}`
  } else {
    line = `Appointment: ${title}`
  }
  const lineText = `${line} — ${when}`
  const parsed = parseQuickMilestone(lineText, today)
  if (!parsed) return null
  // The reason decides the area when the words alone do not.
  const fallback: Record<SuggestionReason, MilestoneCategory> = { prescription: "HEALTH", appointment: "HEALTH", lease: "HOME", move: "HOME", contract: "WORK" }
  const category = reason === "prescription" || reason === "appointment" ? "HEALTH" : parsed.category ?? fallback[reason]
  return { reason, text: lineText, parsed: { ...parsed, category } }
}
