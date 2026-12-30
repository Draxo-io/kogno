/**
 * Settings page (SET-01): what each section shows — the account, the Google
 * integration feature by feature, the Meet import, Claude (MCP connections),
 * the backups and the projects' sensitivity — in one request, and the
 * account fields it edits (date of birth, time zone).
 */

import { waitlistAccessEnabled } from "@/lib/access"
import { prisma } from "@/lib/prisma"
import { parseAllowedEmails } from "@/lib/auth-policy"
import { hasFeatureScopes, type GoogleFeature } from "@/lib/google-scopes"
import { invalid, notFound } from "./errors"
import { toDateOnly } from "./dates"
import { isDictationLanguage } from "@/lib/dictation"
import { deletionGraceDays } from "./account-deletion"
import { effectiveSensitivity } from "./sensitivity"
import { getNotificationSettings, updateNotificationSettings } from "./calendar-suggestions"

const FEATURES: GoogleFeature[] = ["calendar", "calendarWrite", "contacts", "contactsWrite", "drive"]

/** Backups status as last reported to POST /api/cron/backup-status. */
export interface BackupReport {
  ok?: boolean
  lastDumpAt?: string | null
  offsiteAt?: string | null
  hourlyCopies?: number | null
  note?: string | null
}

export async function getSettingsOverview(workspaceId: string) {
  const ws = await prisma.workspace.findUnique({
    where: { id: workspaceId },
    select: { birthDate: true, dictationLanguage: true, user: { select: { id: true, email: true, name: true } } },
  })
  if (!ws) throw notFound("Workspace not found")
  const userId = ws.user.id
  const now = new Date()

  const [account, meet, backup, notifications, tokens, people, projects] = await Promise.all([
    prisma.account.findFirst({ where: { userId, provider: "google" }, select: { scope: true } }),
    prisma.integrationStatus.findUnique({ where: { workspaceId_integration: { workspaceId, integration: "meet" } } }),
    prisma.integrationStatus.findUnique({ where: { workspaceId_integration: { workspaceId, integration: "backup" } } }),
    getNotificationSettings(workspaceId),
    prisma.mcpOAuthToken.findMany({
      where: { workspaceId, revokedAt: null, expiresAt: { gt: now } },
      select: { clientId: true, kind: true, createdAt: true },
    }),
    prisma.person.groupBy({ by: ["avatarSource"], where: { workspaceId, archivedAt: null }, _count: { _all: true } }),
    prisma.project.findMany({
      where: { workspaceId, archivedAt: null },
      select: { id: true, name: true, parentId: true, sensitivity: true, parent: { select: { name: true, sensitivity: true } } },
      orderBy: { name: "asc" },
    }),
  ])

  // Active MCP connections: one per client with a live token.
  const clientIds = [...new Set(tokens.map((t) => t.clientId))]
  const clients = clientIds.length
    ? await prisma.mcpOAuthClient.findMany({ where: { clientId: { in: clientIds } }, select: { clientId: true, metadata: true } })
    : []
  const clientName = (id: string) => {
    const meta = clients.find((c) => c.clientId === id)?.metadata as { client_name?: string } | undefined
    return meta?.client_name || "MCP client"
  }
  const mcpConnections = clientIds.map((id) => ({
    clientId: id,
    name: clientName(id),
    since: tokens.filter((t) => t.clientId === id).reduce<Date | null>((min, t) => (!min || t.createdAt < min ? t.createdAt : min), null),
  }))

  const photos = Object.fromEntries(people.map((p) => [p.avatarSource ?? "NONE", p._count._all])) as Record<string, number>

  return {
    account: {
      email: ws.user.email,
      name: ws.user.name,
      // AUTH-06: sign-ups closed when ALLOWED_EMAILS lists anyone, or the
      // instance only lets in invited waitlist entries (L12).
      signupsClosed: parseAllowedEmails(process.env.ALLOWED_EMAILS).length > 0 || waitlistAccessEnabled(),
      birthDate: ws.birthDate ? ws.birthDate.toISOString().slice(0, 10) : null,
      timeZone: notifications.timeZone,
      // VOZ-02: dictation language hint, and whether dictation is set up on this server.
      dictationLanguage: isDictationLanguage(ws.dictationLanguage) ? ws.dictationLanguage : "auto",
      dictationAvailable: !!process.env.OPENAI_API_KEY,
      // L13: days between asking to delete the account and the purge.
      deletionGraceDays: deletionGraceDays(),
    },
    google: {
      connected: !!account,
      features: Object.fromEntries(FEATURES.map((f) => [f, !!account && hasFeatureScopes(f, account.scope)])) as Record<GoogleFeature, boolean>,
      meet: meet
        ? { lastRunAt: meet.lastRunAt, lastSuccessAt: meet.lastSuccessAt, lastError: meet.lastError, lastErrorCode: meet.lastErrorCode, lastResult: meet.lastResult }
        : null,
      photos,
    },
    mcp: { connections: mcpConnections },
    backups: backup ? { reportedAt: backup.lastRunAt, ...(backup.lastResult as BackupReport | null) } : null,
    projects: projects.map((p) => ({
      id: p.id,
      name: p.parent ? `${p.parent.name} › ${p.name}` : p.name,
      parentId: p.parentId,
      sensitivity: p.sensitivity,
      effectiveSensitivity: effectiveSensitivity(p),
    })),
  }
}

/** Settings → Account: date of birth (YYYY-MM-DD or null), time zone and dictation language (VOZ-02). */
export async function updateAccountSettings(workspaceId: string, input: { birthDate?: unknown; timeZone?: unknown; dictationLanguage?: unknown }) {
  if (input.birthDate !== undefined) {
    let birthDate: Date | null = null
    if (input.birthDate !== null && input.birthDate !== "") {
      if (typeof input.birthDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.birthDate)) throw invalid("Date of birth must be YYYY-MM-DD")
      birthDate = toDateOnly(input.birthDate)
      if (!birthDate || birthDate.getTime() > Date.now() || birthDate.getUTCFullYear() < 1900) throw invalid("Invalid date of birth")
    }
    await prisma.workspace.update({ where: { id: workspaceId }, data: { birthDate } })
  }
  if (input.timeZone !== undefined) {
    if (typeof input.timeZone !== "string" || !input.timeZone) throw invalid("Invalid time zone")
    try { new Intl.DateTimeFormat("en", { timeZone: input.timeZone }) } catch { throw invalid("Invalid time zone") }
    await updateNotificationSettings(workspaceId, { timeZone: input.timeZone })
  }
  if (input.dictationLanguage !== undefined) {
    if (!isDictationLanguage(input.dictationLanguage)) throw invalid("Dictation language must be pt, en or auto")
    await prisma.workspace.update({ where: { id: workspaceId }, data: { dictationLanguage: input.dictationLanguage } })
  }
  return { ok: true }
}

/**
 * The server's backup script reports here (POST /api/cron/backup-status,
 * CRON_SECRET): last dump, last offsite copy, how many hourly copies. Stored
 * per workspace as the "backup" integration status, for Settings → Privacy.
 */
export async function recordBackupStatus(report: BackupReport) {
  const clean: BackupReport = {
    ok: report.ok !== false,
    lastDumpAt: typeof report.lastDumpAt === "string" ? report.lastDumpAt : null,
    offsiteAt: typeof report.offsiteAt === "string" ? report.offsiteAt : null,
    hourlyCopies: typeof report.hourlyCopies === "number" ? Math.max(0, Math.floor(report.hourlyCopies)) : null,
    note: typeof report.note === "string" ? report.note.slice(0, 300) : null,
  }
  const now = new Date()
  const workspaces = await prisma.workspace.findMany({ select: { id: true } })
  for (const w of workspaces) {
    await prisma.integrationStatus.upsert({
      where: { workspaceId_integration: { workspaceId: w.id, integration: "backup" } },
      create: { workspaceId: w.id, integration: "backup", lastRunAt: now, ...(clean.ok && { lastSuccessAt: now }), lastResult: { ...clean } },
      update: { lastRunAt: now, ...(clean.ok && { lastSuccessAt: now }), lastError: clean.ok ? null : clean.note ?? "Backup failed", lastResult: { ...clean } },
    })
  }
  return { recorded: workspaces.length }
}
