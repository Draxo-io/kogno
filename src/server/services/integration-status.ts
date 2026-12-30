/**
 * Integration status (NOT-02): the last run of the Meet import, so a failure
 * (expired Google token, missing Drive scope) shows in "To Review" with
 * "Reconnect Google" instead of failing silently.
 */

import { prisma } from "@/lib/prisma"
import { syncGeminiNotes, type SyncResult } from "@/lib/gemini-notes"

export type ImportErrorCode = "no_token" | "scope_missing" | "auth" | "other"

/** What kind of failure an import error is (pure). */
export function classifyImportError(message: string): ImportErrorCode {
  if (/no google access token|no_token/i.test(message)) return "no_token"
  if (/\(403\)|insufficient|scope/i.test(message)) return "scope_missing"
  if (/\(401\)|invalid_grant|unauthenticated/i.test(message)) return "auth"
  return "other"
}

/** Incremental runs look this far back before the last success (clock skew, Drive indexing lag). */
export const INCREMENTAL_MARGIN_MS = 2 * 60 * 60 * 1000
/** A full listing (every document, retries failed ones) at most this often. */
export const FULL_SCAN_EVERY_MS = 24 * 60 * 60 * 1000

type MeetStatus = { lastSuccessAt: Date | null; lastResult: unknown } | null

/**
 * Whether this run lists every document or only those modified since the last
 * success (minus a margin). Full when there was no success yet, the last run
 * ran out of time (partial), or the last full listing is over a day old.
 */
export function planMeetScan(status: MeetStatus, now: Date): { full: boolean; modifiedSince: Date | null } {
  const last = (status?.lastResult ?? {}) as { partial?: boolean; fullScanAt?: string }
  const fullScanAt = last.fullScanAt ? new Date(last.fullScanAt) : null
  const full =
    !status?.lastSuccessAt ||
    !!last.partial ||
    !fullScanAt || Number.isNaN(fullScanAt.getTime()) ||
    now.getTime() - fullScanAt.getTime() >= FULL_SCAN_EVERY_MS
  return full
    ? { full: true, modifiedSince: null }
    : { full: false, modifiedSince: new Date(status!.lastSuccessAt!.getTime() - INCREMENTAL_MARGIN_MS) }
}

/** Runs the Meet import and records how it went. Re-throws the error after recording it. */
export async function runMeetImport(workspaceId: string, opts: { budgetMs?: number; full?: boolean } = {}): Promise<SyncResult> {
  const now = new Date()
  try {
    const status = opts.full ? null : await getMeetImportStatus(workspaceId).catch(() => null)
    const plan = opts.full ? { full: true, modifiedSince: null } : planMeetScan(status, now)
    const r = await syncGeminiNotes(workspaceId, { budgetMs: opts.budgetMs, modifiedSince: plan.modifiedSince })
    const previousFullScanAt = (status?.lastResult as { fullScanAt?: string } | null | undefined)?.fullScanAt
    const lastResult = {
      scanned: r.scanned, created: r.created, attached: r.attached, updated: r.updated, failed: r.failed, partial: r.partial,
      fullScanAt: plan.full ? now.toISOString() : previousFullScanAt ?? null,
    }
    await prisma.integrationStatus.upsert({
      where: { workspaceId_integration: { workspaceId, integration: "meet" } },
      create: { workspaceId, integration: "meet", lastRunAt: now, lastSuccessAt: now, lastResult },
      update: { lastRunAt: now, lastSuccessAt: now, lastError: null, lastErrorCode: null, lastResult },
    })
    return r
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await prisma.integrationStatus.upsert({
      where: { workspaceId_integration: { workspaceId, integration: "meet" } },
      create: { workspaceId, integration: "meet", lastRunAt: now, lastError: message.slice(0, 500), lastErrorCode: classifyImportError(message) },
      update: { lastRunAt: now, lastError: message.slice(0, 500), lastErrorCode: classifyImportError(message) },
    }).catch(() => {})
    throw err
  }
}

export async function getMeetImportStatus(workspaceId: string) {
  return prisma.integrationStatus.findUnique({ where: { workspaceId_integration: { workspaceId, integration: "meet" } } })
}
