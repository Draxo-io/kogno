/**
 * Client types of the Milestones page (the JSON of GET /api/milestones) and
 * the category colours shared by its views.
 */

import type { DatePrecision, EvidenceType, LineKind, MilestoneCategory, MilestoneKind } from "@/lib/milestones"

export interface MilestoneItem {
  id: string
  lineId: string | null
  lineTitle: string | null
  category: MilestoneCategory
  kind: MilestoneKind
  date: string // YYYY-MM-DD
  datePrecision: DatePrecision
  title: string
  details: string | null
  dose: string | null
  evidence: { type: EvidenceType; ref: string; label: string | null } | null
  project: { id: string; name: string } | null
  restricted: boolean
  createdVia: string
}

export interface LineItem {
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

export interface MilestonesData {
  milestones: MilestoneItem[]
  lines: LineItem[]
  hiddenRestricted: number
  birthDate: string | null
  /** FEATURE_HEALTH_MILESTONES; false hides the Health area. */
  healthEnabled?: boolean
}

/** Fixed hues per area, readable on light and dark backgrounds. */
export const CATEGORY_COLOR: Record<MilestoneCategory, string> = {
  HEALTH: "#e11d48",
  HOME: "#d97706",
  FAMILY: "#059669",
  WORK: "#6366f1",
  RELATIONSHIPS: "#a855f7",
  OTHER: "#71717a",
}

/** Where a milestone's evidence opens. */
export function evidenceHref(e: MilestoneItem["evidence"]): string | null {
  if (!e) return null
  if (e.type === "NOTE") return `/notes/${encodeURIComponent(e.ref)}`
  if (e.type === "EMAIL") return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(e.ref)}`
  return /^https?:\/\//i.test(e.ref) ? e.ref : null
}

export const EVIDENCE_LABEL: Record<EvidenceType, string> = { NOTE: "Note", DRIVE: "Drive", EMAIL: "Email", URL: "Link" }

/** The user's calendar day in the browser. */
export function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
