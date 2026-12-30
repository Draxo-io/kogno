/**
 * Milestones service (TML-01 / TML-02 / TML-03 plumbing) — the one write path
 * for Milestone and MilestoneLine, used by the routes, the MCP (internal API)
 * and the bulk import.
 *
 * - A milestone belongs to a line when it is a START / CHANGE / END of
 *   something that lasts: the line is found by title (case- and
 *   accent-insensitive) or created. A line's milestones share its category.
 * - Sensitivity (UNI-06): HEALTH milestones, and those of an effectively
 *   RESTRICTED project, are restricted — listMilestones leaves them out
 *   unless the caller asks for them, and the journal never stores titles.
 * - Soft delete only; every write is journaled (entity MILESTONE).
 */

import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { assertOwned } from "@/lib/workspace-guard"
import type { CreatedVia } from "@/lib/created-via"
import { HEALTH_MILESTONES_OFF, healthMilestonesEnabled } from "@/lib/features"
import {
  DATE_PRECISIONS, EVIDENCE_TYPES, LINE_KINDS, MILESTONE_CATEGORIES, MILESTONE_KINDS,
  inferCategory, inferLineKind, isRestrictedMilestone, lineIsOpen, lineKey, lineSummary, milestoneConfirmation,
  normalizeDose, parseFuzzyDate, parseQuickMilestone, pickEnum,
  type DatePrecision, type EvidenceType, type LineKind, type LinePoint, type MilestoneCategory, type MilestoneKind,
} from "@/lib/milestones"
import { effectiveSensitivity, type Sensitivity } from "./sensitivity"
import { dateOnlyString } from "./dates"
import { invalid, notFound } from "./errors"
import { workspaceToday } from "./workspace-day"

// ─── Inputs ───────────────────────────────────────────────

export interface EvidenceInput { type?: string | null; ref?: string | null; label?: string | null }

export interface MilestoneInput {
  /** The one-line quick add ("Started X 10 mg — Mar 2024"); explicit fields win over it. */
  text?: string | null
  title?: string | null
  category?: string | null
  kind?: string | null
  /** "2024-03", "march 2024", "15/03/2024", "today"… */
  date?: string | null
  /** Overrides the precision the date implies. */
  datePrecision?: string | null
  /** What the line is about ("Metformin"); START/CHANGE/END attach to it. */
  line?: string | null
  lineId?: string | null
  lineKind?: string | null
  /** Marks the line as a medication (voice: "medication: Metformin"). */
  medication?: string | null
  dose?: string | null
  details?: string | null
  evidence?: EvidenceInput | null
  projectId?: string | null
  createdVia?: CreatedVia
  /** The user's calendar day (YYYY-MM-DD); default: the workspace's today. */
  today?: string | null
}

/** The resolved fields of a milestone before it is written (also the dry run of the bulk import). */
export interface MilestoneDraft {
  title: string
  category: MilestoneCategory
  kind: MilestoneKind
  date: string
  datePrecision: DatePrecision
  dateAssumed: boolean
  dose: string | null
  details: string | null
  lineTitle: string | null
  lineKind: LineKind
  lineId: string | null
  evidence: { type: EvidenceType; ref: string; label: string | null } | null
  projectId: string | null
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined)

function oneOf<T extends readonly string[]>(list: T, v: unknown, what: string): T[number] | undefined {
  if (v === undefined || v === null || v === "") return undefined
  const picked = pickEnum(list, v)
  if (!picked) throw invalid(`Invalid ${what}: ${String(v)}`)
  return picked
}

/** Evidence: a note id (checked), a Drive / other link, or a Gmail message id. The type is guessed for links. */
async function resolveEvidence(workspaceId: string, e: EvidenceInput | null | undefined): Promise<MilestoneDraft["evidence"]> {
  const ref = str(e?.ref)
  if (!ref) return null
  let type = oneOf(EVIDENCE_TYPES, e?.type, "evidence type")
  if (!type) {
    if (/^https?:\/\/(drive|docs)\.google\.com\//i.test(ref)) type = "DRIVE"
    else if (/^https?:\/\//i.test(ref)) type = "URL"
    else throw invalid("evidence.type is required unless evidence.ref is a link (note | drive | email | url)")
  }
  if ((type === "DRIVE" || type === "URL") && !/^https?:\/\//i.test(ref)) throw invalid("A Drive or URL evidence must be a link")
  if (type === "NOTE") await assertOwned(workspaceId, "note", ref)
  return { type, ref, label: str(e?.label) ?? null }
}

/** FEATURE_HEALTH_MILESTONES off (the hosted cloud): health is never stored. */
function assertHealthAllowed(category: MilestoneCategory) {
  if (category === "HEALTH" && !healthMilestonesEnabled()) throw invalid(HEALTH_MILESTONES_OFF)
}

/** Turns an input (quick text and/or fields) into the fields to store. Never writes. */
export async function draftMilestone(workspaceId: string, input: MilestoneInput): Promise<MilestoneDraft> {
  const today = str(input.today) ?? (await workspaceToday(workspaceId))
  const quick = str(input.text) ? parseQuickMilestone(input.text!, today) : null

  // Date: explicit, else the quick text's, else today.
  let date = quick?.date ?? today
  let datePrecision: DatePrecision = quick?.precision ?? "DAY"
  let dateAssumed = quick ? !quick.dateFound : true
  if (str(input.date)) {
    const f = parseFuzzyDate(input.date!, today)
    if (!f) throw invalid(`Invalid date: ${input.date} (use e.g. 2024-03-15, 2024-03, "march 2024", 2024)`)
    date = f.date
    datePrecision = f.precision
    dateAssumed = false
  }
  datePrecision = oneOf(DATE_PRECISIONS, input.datePrecision, "date precision") ?? datePrecision
  if (datePrecision === "MONTH") date = `${date.slice(0, 7)}-01`
  if (datePrecision === "YEAR") date = `${date.slice(0, 4)}-01-01`

  const title = str(input.title) ?? quick?.title
  if (!title) throw invalid("Title is required")

  const medication = str(input.medication)
  const lineTitle = medication ?? str(input.line) ?? quick?.lineTitle ?? null
  const dose = str(input.dose) ? normalizeDose(input.dose!) : quick?.dose ?? null
  let kind = oneOf(MILESTONE_KINDS, input.kind, "kind") ?? quick?.kind ?? (lineTitle ? (dose ? "CHANGE" : "START") : "SINGLE")
  if (kind !== "SINGLE" && !lineTitle && !str(input.lineId)) kind = "SINGLE"

  // An existing line decides the category.
  let lineId: string | null = null
  let lineCategory: MilestoneCategory | null = null
  let existingLineKind: LineKind | null = null
  if (str(input.lineId)) {
    const line = await prisma.milestoneLine.findFirst({ where: { id: input.lineId!, workspaceId, archivedAt: null }, select: { id: true, category: true, kind: true, title: true } })
    if (!line) throw notFound("Milestone line not found")
    lineId = line.id
    lineCategory = line.category
    existingLineKind = line.kind
  } else if (lineTitle && kind !== "SINGLE") {
    const found = await findLineByTitle(workspaceId, lineTitle)
    if (found) {
      lineId = found.id
      lineCategory = found.category
      existingLineKind = found.kind
    }
  }

  const explicitCategory = oneOf(MILESTONE_CATEGORIES, input.category, "category")
  const category: MilestoneCategory = lineCategory ?? explicitCategory ?? (medication || dose ? "HEALTH" : null) ?? quick?.category ?? inferCategory(`${title} ${lineTitle ?? ""}`) ?? "OTHER"
  assertHealthAllowed(category)
  const lineKind: LineKind = oneOf(LINE_KINDS, input.lineKind, "line kind")
    ?? existingLineKind
    ?? (medication ? "MEDICATION" : quick?.lineKind ?? inferLineKind(title, dose, category))

  return {
    title,
    category,
    kind,
    date,
    datePrecision,
    dateAssumed,
    dose: dose ?? null,
    details: str(input.details) ?? null,
    lineTitle: kind === "SINGLE" ? null : lineTitle,
    lineKind,
    lineId: kind === "SINGLE" ? null : lineId,
    evidence: await resolveEvidence(workspaceId, input.evidence),
    projectId: str(input.projectId) ? (await assertOwned(workspaceId, "project", input.projectId))[0] : null,
  }
}

/** An active line with this title (compared folded: "metformina" = "Metformina"). */
export async function findLineByTitle(workspaceId: string, title: string) {
  const key = lineKey(title)
  if (!key) return null
  // A workspace has a few dozen lines: compare them all, folded (accents, case).
  const lines = await prisma.milestoneLine.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true, title: true, category: true, kind: true },
    orderBy: { createdAt: "asc" },
    take: 2000,
  })
  return lines.find((l) => lineKey(l.title) === key) ?? null
}

// ─── Writes ───────────────────────────────────────────────

const milestoneSelect = {
  id: true, lineId: true, category: true, kind: true, date: true, datePrecision: true, title: true, details: true, dose: true,
  evidenceType: true, evidenceRef: true, evidenceLabel: true, projectId: true, createdVia: true, createdAt: true, updatedAt: true,
  line: { select: { id: true, title: true, kind: true, category: true } },
} as const

/**
 * Journal metadata without titles: milestone facts never reach the journal
 * (read by get_journal). Restricted areas (health) don't even name the area.
 */
const journalMeta = (category: string, extra: Record<string, unknown> = {}) =>
  isRestrictedMilestone({ category }) ? { restricted: true, ...extra } : { category, ...extra }

export async function createMilestone(workspaceId: string, input: MilestoneInput, opts: { origin?: string } = {}) {
  const d = await draftMilestone(workspaceId, input)
  const createdVia = input.createdVia ?? "APP"
  let lineId = d.lineId
  let lineCreated = false
  if (!lineId && d.lineTitle) {
    const line = await prisma.milestoneLine.create({
      data: { workspaceId, category: d.category, kind: d.lineKind, title: d.lineTitle, createdVia },
      select: { id: true },
    })
    lineId = line.id
    lineCreated = true
    await logJournalEntry(workspaceId, "CREATED", "MILESTONE", line.id, journalMeta(d.category, { line: true, ...(opts.origin && { origin: opts.origin }) }))
  } else if (lineId && d.lineKind === "MEDICATION") {
    // A dose on a line that was "other" makes it a medication line.
    await prisma.milestoneLine.updateMany({ where: { id: lineId, workspaceId, kind: "OTHER" }, data: { kind: "MEDICATION" } })
  }

  const milestone = await prisma.milestone.create({
    data: {
      workspaceId,
      lineId,
      category: d.category,
      kind: d.kind,
      date: new Date(`${d.date}T00:00:00.000Z`),
      datePrecision: d.datePrecision,
      title: d.title,
      details: d.details,
      dose: d.dose,
      evidenceType: d.evidence?.type ?? null,
      evidenceRef: d.evidence?.ref ?? null,
      evidenceLabel: d.evidence?.label ?? null,
      projectId: d.projectId,
      createdVia,
    },
    select: milestoneSelect,
  })
  await logJournalEntry(workspaceId, "CREATED", "MILESTONE", milestone.id, journalMeta(d.category, opts.origin ? { origin: opts.origin } : {}))
  return {
    milestone,
    lineCreated,
    dateAssumed: d.dateAssumed,
    confirmation: milestoneConfirmation({
      title: d.title, kind: d.kind, category: d.category, lineTitle: milestone.line?.title ?? d.lineTitle,
      dose: d.dose, date: d.date, precision: d.datePrecision,
    }),
  }
}

export interface MilestoneUpdate {
  title?: string | null
  details?: string | null
  category?: string | null
  kind?: string | null
  date?: string | null
  datePrecision?: string | null
  dose?: string | null
  evidence?: EvidenceInput | null
  /** Attach to (or create) the line with this title; "" detaches. */
  line?: string | null
  today?: string | null
}

export async function updateMilestone(workspaceId: string, id: string, patch: MilestoneUpdate) {
  const existing = await prisma.milestone.findFirst({ where: { id, workspaceId, archivedAt: null }, select: milestoneSelect })
  if (!existing) throw notFound("Milestone not found")
  const data: Record<string, unknown> = {}

  if (patch.title !== undefined) {
    if (!str(patch.title)) throw invalid("Title is required")
    data.title = patch.title!.trim()
  }
  if (patch.details !== undefined) data.details = str(patch.details) ?? null
  if (patch.dose !== undefined) data.dose = str(patch.dose) ? normalizeDose(patch.dose!) : null
  const kind = oneOf(MILESTONE_KINDS, patch.kind, "kind")
  if (kind) data.kind = kind
  let precision = oneOf(DATE_PRECISIONS, patch.datePrecision, "date precision") ?? existing.datePrecision
  let day = existing.date.toISOString().slice(0, 10)
  if (str(patch.date)) {
    const today = str(patch.today) ?? (await workspaceToday(workspaceId))
    const f = parseFuzzyDate(patch.date!, today)
    if (!f) throw invalid(`Invalid date: ${patch.date}`)
    day = f.date
    if (!patch.datePrecision) precision = f.precision
  }
  if (str(patch.date) || patch.datePrecision) {
    if (precision === "MONTH") day = `${day.slice(0, 7)}-01`
    if (precision === "YEAR") day = `${day.slice(0, 4)}-01-01`
    data.date = new Date(`${day}T00:00:00.000Z`)
    data.datePrecision = precision
  }
  if (patch.evidence !== undefined) {
    const ev = await resolveEvidence(workspaceId, patch.evidence)
    data.evidenceType = ev?.type ?? null
    data.evidenceRef = ev?.ref ?? null
    data.evidenceLabel = ev?.label ?? null
  }

  let category = (oneOf(MILESTONE_CATEGORIES, patch.category, "category") ?? existing.category) as MilestoneCategory
  assertHealthAllowed(category)
  if (patch.line !== undefined) {
    if (!str(patch.line)) data.lineId = null
    else {
      const found = await findLineByTitle(workspaceId, patch.line!)
      if (found) {
        data.lineId = found.id
        category = found.category
      } else {
        const line = await prisma.milestoneLine.create({
          data: { workspaceId, category, kind: inferLineKind(patch.line!, (data.dose as string | null) ?? existing.dose, category), title: patch.line!.trim() },
          select: { id: true },
        })
        data.lineId = line.id
        await logJournalEntry(workspaceId, "CREATED", "MILESTONE", line.id, journalMeta(category, { line: true }))
      }
    }
  }
  if (category !== existing.category) data.category = category

  const milestone = await prisma.milestone.update({ where: { id: existing.id }, data, select: milestoneSelect })
  // Everything on a line shares its area: moving one moves the line.
  if (data.category && milestone.lineId) {
    await prisma.milestoneLine.updateMany({ where: { id: milestone.lineId, workspaceId }, data: { category } })
    await prisma.milestone.updateMany({ where: { workspaceId, lineId: milestone.lineId }, data: { category } })
  }
  await logJournalEntry(workspaceId, "EDITED", "MILESTONE", id, journalMeta(milestone.category))
  return {
    milestone,
    confirmation: milestoneConfirmation({
      title: milestone.title, kind: milestone.kind, category: milestone.category, lineTitle: milestone.line?.title,
      dose: milestone.dose, date: milestone.date.toISOString().slice(0, 10), precision: milestone.datePrecision,
    }, "Updated"),
  }
}

/** Soft delete. A line left without milestones is archived with its last one. */
export async function archiveMilestone(workspaceId: string, id: string) {
  const existing = await prisma.milestone.findFirst({ where: { id, workspaceId, archivedAt: null }, select: { id: true, lineId: true, category: true, title: true } })
  if (!existing) throw notFound("Milestone not found")
  const now = new Date()
  await prisma.milestone.update({ where: { id }, data: { archivedAt: now } })
  await logJournalEntry(workspaceId, "ARCHIVED", "MILESTONE", id, journalMeta(existing.category))
  if (existing.lineId) {
    const left = await prisma.milestone.count({ where: { workspaceId, lineId: existing.lineId, archivedAt: null } })
    if (left === 0) {
      await prisma.milestoneLine.updateMany({ where: { id: existing.lineId, workspaceId, archivedAt: null }, data: { archivedAt: now } })
      await logJournalEntry(workspaceId, "ARCHIVED", "MILESTONE", existing.lineId, journalMeta(existing.category, { line: true }))
    }
  }
  return { id, confirmation: `Archived from Milestones: ${existing.title}.` }
}

/** Undo of an archive (Settings → AI & MCP): the milestone, and its line if it was archived with it. */
export async function restoreMilestone(workspaceId: string, id: string) {
  const existing = await prisma.milestone.findFirst({ where: { id, workspaceId }, select: { id: true, lineId: true, category: true } })
  if (!existing) throw notFound("Milestone not found")
  await prisma.milestone.update({ where: { id }, data: { archivedAt: null } })
  if (existing.lineId) await prisma.milestoneLine.updateMany({ where: { id: existing.lineId, workspaceId }, data: { archivedAt: null } })
  await logJournalEntry(workspaceId, "EDITED", "MILESTONE", id, journalMeta(existing.category, { action: "restored" }))
  return { id }
}

export async function updateLine(workspaceId: string, id: string, patch: { title?: string | null; category?: string | null; kind?: string | null }) {
  const line = await prisma.milestoneLine.findFirst({ where: { id, workspaceId, archivedAt: null }, select: { id: true, category: true } })
  if (!line) throw notFound("Milestone line not found")
  const data: Record<string, unknown> = {}
  if (patch.title !== undefined) {
    if (!str(patch.title)) throw invalid("Title is required")
    data.title = patch.title!.trim()
  }
  const category = oneOf(MILESTONE_CATEGORIES, patch.category, "category")
  if (category) assertHealthAllowed(category)
  if (category) data.category = category
  const kind = oneOf(LINE_KINDS, patch.kind, "line kind")
  if (kind) data.kind = kind
  const updated = await prisma.milestoneLine.update({ where: { id }, data, select: { id: true, title: true, category: true, kind: true } })
  if (category && category !== line.category) {
    await prisma.milestone.updateMany({ where: { workspaceId, lineId: id }, data: { category } })
  }
  await logJournalEntry(workspaceId, "EDITED", "MILESTONE", id, journalMeta(updated.category, { line: true }))
  return updated
}

/** Archives a line and all its milestones. */
export async function archiveLine(workspaceId: string, id: string) {
  const line = await prisma.milestoneLine.findFirst({ where: { id, workspaceId, archivedAt: null }, select: { id: true, category: true } })
  if (!line) throw notFound("Milestone line not found")
  const now = new Date()
  await prisma.milestone.updateMany({ where: { workspaceId, lineId: id, archivedAt: null }, data: { archivedAt: now } })
  await prisma.milestoneLine.update({ where: { id }, data: { archivedAt: now } })
  await logJournalEntry(workspaceId, "ARCHIVED", "MILESTONE", id, journalMeta(line.category, { line: true }))
  return { id }
}

// ─── Reads ────────────────────────────────────────────────

export interface MilestoneFilters {
  category?: string | null
  /** Line title (folded match) — naming the medicine is an explicit ask. */
  line?: string | null
  query?: string | null
  from?: string | null
  to?: string | null
  /** UNI-06: include HEALTH and restricted-project milestones. */
  includeRestricted?: boolean
  limit?: number
  /** A note's box: milestones of these projects… */
  projectIds?: string[] | null
  /** …or recorded from this note (evidence). */
  evidenceNoteId?: string | null
}

type ProjectSens = { sensitivity: Sensitivity; parent: { sensitivity: Sensitivity } | null } | null

export interface MilestoneView {
  id: string
  lineId: string | null
  lineTitle: string | null
  category: MilestoneCategory
  kind: MilestoneKind
  date: string
  datePrecision: DatePrecision
  title: string
  details: string | null
  dose: string | null
  evidence: { type: EvidenceType; ref: string; label: string | null } | null
  project: { id: string; name: string } | null
  restricted: boolean
  createdVia: string
}

export interface LineView {
  id: string
  title: string
  category: MilestoneCategory
  kind: LineKind
  open: boolean
  start: string | null
  end: string | null
  summary: string
  restricted: boolean
}

/**
 * The workspace's milestones and lines. Restricted ones (health, restricted
 * projects) are left out unless `includeRestricted`, the category is HEALTH,
 * or a line is named; `hiddenRestricted` counts what was left out.
 */
export async function listMilestones(workspaceId: string, f: MilestoneFilters = {}) {
  const category = oneOf(MILESTONE_CATEGORIES, f.category, "category")
  const explicit = !!f.includeRestricted || category === "HEALTH" || !!str(f.line)
  const where: Record<string, unknown> = { workspaceId, archivedAt: null }
  if (category) where.category = category
  // Flag off: health rows written before it was turned off stay hidden.
  if (!healthMilestonesEnabled()) where.AND = [{ category: { not: "HEALTH" } }]
  const fromD = str(f.from) ? parseFuzzyDate(f.from!, "2100-01-01") : null
  const toD = str(f.to) ? parseFuzzyDate(f.to!, "2100-01-01") : null
  if (str(f.from) && !fromD) throw invalid(`Invalid date: ${f.from}`)
  if (str(f.to) && !toD) throw invalid(`Invalid date: ${f.to}`)
  if (fromD || toD) {
    where.date = {
      ...(fromD && { gte: new Date(`${fromD.date}T00:00:00.000Z`) }),
      ...(toD && { lte: new Date(`${endOf(toD.date, toD.precision)}T00:00:00.000Z`) }),
    }
  }
  if (str(f.query)) {
    where.OR = [
      { title: { contains: f.query!.trim(), mode: "insensitive" } },
      { details: { contains: f.query!.trim(), mode: "insensitive" } },
      { line: { title: { contains: f.query!.trim(), mode: "insensitive" } } },
    ]
  }

  const projectIds = (f.projectIds ?? []).filter(Boolean)
  const noteId = str(f.evidenceNoteId) ? f.evidenceNoteId!.trim() : null
  if (projectIds.length || noteId) {
    where.AND = [
      ...((where.AND as unknown[]) ?? []),
      { OR: [
        ...(projectIds.length ? [{ projectId: { in: projectIds } }] : []),
        ...(noteId ? [{ evidenceRef: noteId }] : []),
      ] },
    ]
  }

  const rows = await prisma.milestone.findMany({
    where,
    select: {
      ...milestoneSelect,
      project: { select: { id: true, name: true, sensitivity: true, parent: { select: { sensitivity: true } } } },
    },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    take: Math.min(Math.max(f.limit ?? 2000, 1), 5000),
  })

  const lineFilter = str(f.line) ? lineKey(f.line!) : null
  const views: MilestoneView[] = []
  let hiddenRestricted = 0
  for (const r of rows) {
    if (lineFilter && !(r.line && lineKey(r.line.title).includes(lineFilter))) continue
    const restricted = isRestrictedMilestone({ category: r.category, projectRestricted: projectRestricted(r.project) })
    if (restricted && !explicit) {
      hiddenRestricted++
      continue
    }
    views.push({
      id: r.id, lineId: r.lineId, lineTitle: r.line?.title ?? null, category: r.category, kind: r.kind,
      date: r.date.toISOString().slice(0, 10), datePrecision: r.datePrecision, title: r.title, details: r.details, dose: r.dose,
      evidence: r.evidenceType && r.evidenceRef ? { type: r.evidenceType, ref: r.evidenceRef, label: r.evidenceLabel } : null,
      project: r.project ? { id: r.project.id, name: r.project.name } : null,
      restricted, createdVia: r.createdVia,
    })
  }

  // Lines are built from the milestones shown (a filtered list gives filtered lines).
  const byLine = new Map<string, MilestoneView[]>()
  for (const v of views) if (v.lineId) byLine.set(v.lineId, [...(byLine.get(v.lineId) ?? []), v])
  const lineRows = byLine.size
    ? await prisma.milestoneLine.findMany({ where: { workspaceId, archivedAt: null, id: { in: [...byLine.keys()] } }, select: { id: true, title: true, category: true, kind: true } })
    : []
  const lines: LineView[] = lineRows.map((l) => {
    const ms = byLine.get(l.id) ?? []
    const pts = ms.map(toPoint)
    const open = lineIsOpen(pts)
    const starts = pts.filter((p) => p.kind !== "END").map((p) => p.date).sort()
    const ends = pts.filter((p) => p.kind === "END").map((p) => p.date).sort()
    return {
      id: l.id, title: l.title, category: l.category, kind: l.kind, open,
      start: starts[0] ?? null, end: open ? null : ends[ends.length - 1] ?? null,
      summary: lineSummary(l.title, pts),
      restricted: ms.some((m) => m.restricted),
    }
  }).sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""))

  return { milestones: views, lines, hiddenRestricted }
}

function projectRestricted(p: ProjectSens): boolean {
  return !!p && effectiveSensitivity(p) === "RESTRICTED"
}

function endOf(day: string, precision: DatePrecision): string {
  if (precision === "YEAR") return `${day.slice(0, 4)}-12-31`
  if (precision === "MONTH") {
    const [y, m] = day.split("-").map(Number)
    return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
  }
  return day
}

const toPoint = (v: MilestoneView): LinePoint => ({ id: v.id, kind: v.kind, date: v.date, precision: v.datePrecision, dose: v.dose, title: v.title })

/** Settings → Account's birth date, for the seven-year view. */
export async function birthDateOf(workspaceId: string): Promise<string | null> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { birthDate: true } })
  return dateOnlyString(ws?.birthDate ?? null)
}

// ─── TML-03 plumbing: bulk create from approved proposals ─

/**
 * One proposal of the "fill the past" agent, approved by the user. Every
 * proposal carries its evidence; one without becomes a question
 * (`needs_evidence`), never a milestone.
 */
export interface MilestoneProposal {
  title?: string
  text?: string
  category?: string
  kind?: string
  date?: string
  date_precision?: string
  line?: string
  line_kind?: string
  dose?: string
  details?: string
  evidence?: EvidenceInput
}

export type ProposalStatus = "would_create" | "created" | "duplicate" | "needs_evidence" | "invalid"

export interface ProposalResult {
  index: number
  status: ProposalStatus
  error?: string
  milestone?: { id?: string; title: string; category: MilestoneCategory; kind: MilestoneKind; date: string; datePrecision: DatePrecision; line: string | null; lineIsNew: boolean; dose: string | null }
  duplicateOf?: string
}

export const MAX_PROPOSALS = 500

/**
 * Creates milestones from an approved proposal list. **Dry run by default**:
 * `apply: true` writes. Proposals are handled oldest first (a START before
 * its CHANGEs), duplicates (same area + kind + date + title) are skipped, so running it twice is safe.
 */
export async function bulkCreateMilestones(workspaceId: string, proposals: unknown, opts: { apply?: boolean; createdVia?: CreatedVia } = {}) {
  if (!Array.isArray(proposals)) throw invalid("proposals must be an array")
  if (proposals.length > MAX_PROPOSALS) throw invalid(`At most ${MAX_PROPOSALS} proposals per call`)
  const apply = opts.apply === true
  const today = await workspaceToday(workspaceId)
  const results: ProposalResult[] = []

  const prepared: { index: number; p: MilestoneProposal; sortKey: string }[] = proposals.map((raw, index) => {
    const p = (raw && typeof raw === "object" ? raw : {}) as MilestoneProposal
    const f = typeof p.date === "string" ? parseFuzzyDate(p.date, today) : null
    return { index, p, sortKey: f?.date ?? "9999" }
  })
  prepared.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || kindOrder(a.p.kind) - kindOrder(b.p.kind) || a.index - b.index)

  // Lines a dry run would create, so later proposals of the same line say "existing".
  const plannedLines = new Set<string>()

  for (const { index, p } of prepared) {
    if (!str(p.evidence?.ref)) {
      results.push({ index, status: "needs_evidence", error: "No evidence: ask the user instead of saving it" })
      continue
    }
    if (!str(p.date)) {
      results.push({ index, status: "invalid", error: "date is required" })
      continue
    }
    const input: MilestoneInput = {
      text: p.text, title: p.title, category: p.category, kind: p.kind, date: p.date, datePrecision: p.date_precision,
      line: p.line, lineKind: p.line_kind, dose: p.dose, details: p.details, evidence: p.evidence,
      createdVia: opts.createdVia ?? "IMPORT", today,
    }
    let d: MilestoneDraft
    try {
      d = await draftMilestone(workspaceId, input)
    } catch (err) {
      results.push({ index, status: "invalid", error: err instanceof Error ? err.message : String(err) })
      continue
    }
    const dup = await findDuplicate(workspaceId, d)
    const lineIsNew = !!d.lineTitle && !d.lineId && !plannedLines.has(lineKey(d.lineTitle))
    const preview = { title: d.title, category: d.category, kind: d.kind, date: d.date, datePrecision: d.datePrecision, line: d.lineTitle, lineIsNew, dose: d.dose }
    if (dup) {
      results.push({ index, status: "duplicate", duplicateOf: dup, milestone: preview })
      continue
    }
    if (!apply) {
      if (d.lineTitle) plannedLines.add(lineKey(d.lineTitle))
      results.push({ index, status: "would_create", milestone: preview })
      continue
    }
    const created = await createMilestone(workspaceId, input, { origin: "import" })
    results.push({ index, status: "created", milestone: { ...preview, id: created.milestone.id, lineIsNew: created.lineCreated } })
  }

  results.sort((a, b) => a.index - b.index)
  const count = (s: ProposalStatus) => results.filter((r) => r.status === s).length
  const summary = { total: results.length, would_create: count("would_create"), created: count("created"), duplicate: count("duplicate"), needs_evidence: count("needs_evidence"), invalid: count("invalid") }
  return {
    dryRun: !apply,
    summary,
    results,
    confirmation: apply
      ? `Saved ${summary.created} milestone${summary.created === 1 ? "" : "s"} in Milestones; ${summary.duplicate} already there, ${summary.needs_evidence + summary.invalid} left out.`
      : `Dry run: ${summary.would_create} would be saved in Milestones, ${summary.duplicate} already there, ${summary.needs_evidence + summary.invalid} left out. Nothing was saved.`,
  }
}

const kindOrder = (k: unknown) => ({ START: 0, CHANGE: 1, SINGLE: 2, END: 3 } as Record<string, number>)[String(k ?? "").toUpperCase()] ?? 2

async function findDuplicate(workspaceId: string, d: MilestoneDraft): Promise<string | null> {
  // Same area, kind, day and title. Evidence alone is not enough: one document
  // often proves several milestones on the same day (a lease: the move and
  // living together; a CV: two jobs in the same year).
  const date = new Date(`${d.date}T00:00:00.000Z`)
  const same = await prisma.milestone.findMany({ where: { workspaceId, archivedAt: null, kind: d.kind, date, category: d.category }, select: { id: true, title: true } })
  return same.find((m) => lineKey(m.title) === lineKey(d.title))?.id ?? null
}
