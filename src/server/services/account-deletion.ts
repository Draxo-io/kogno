/**
 * L13 — deleting an account. The request stops all access at once (the app
 * shows only the pending-deletion screen, MCP tokens are revoked and refused,
 * the context key is dropped) and the account is purged
 * ACCOUNT_DELETION_GRACE_DAYS later (30 by default; 0 purges on the next
 * run) by /api/cron/purge-accounts. Until then the user can cancel or
 * download the export. The purge deletes the User row; every table hangs off
 * it or off the Workspace with ON DELETE CASCADE. The waitlist entry goes
 * too, and Google tokens are revoked at Google (best effort).
 */
import { prisma } from "@/lib/prisma"
import { invalid, notFound } from "./errors"

const DAY_MS = 86_400_000

export function deletionGraceDays(): number {
  const raw = process.env.ACCOUNT_DELETION_GRACE_DAYS
  const n = raw === undefined || raw === "" ? 30 : Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 30
}

/** When an account whose deletion was requested at `requestedAt` is purged. */
export function purgeDate(requestedAt: Date, graceDays = deletionGraceDays()): Date {
  return new Date(requestedAt.getTime() + graceDays * DAY_MS)
}

export interface DeletionState {
  requestedAt: string
  purgeAt: string
}

export async function getDeletionState(workspaceId: string): Promise<DeletionState | null> {
  const w = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { deletionRequestedAt: true } })
  if (!w?.deletionRequestedAt) return null
  return { requestedAt: w.deletionRequestedAt.toISOString(), purgeAt: purgeDate(w.deletionRequestedAt).toISOString() }
}

/** `confirmEmail` must be the account's email, typed by the user. */
export async function requestAccountDeletion(workspaceId: string, confirmEmail: unknown, now = new Date()): Promise<DeletionState> {
  const w = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { deletionRequestedAt: true, user: { select: { email: true } } } })
  if (!w) throw notFound("Workspace not found")
  const email = (w.user.email ?? "").trim().toLowerCase()
  if (typeof confirmEmail !== "string" || !email || confirmEmail.trim().toLowerCase() !== email) {
    throw invalid("Type your account's email to confirm")
  }
  const requestedAt = w.deletionRequestedAt ?? now
  await prisma.$transaction([
    prisma.workspace.update({ where: { id: workspaceId }, data: { deletionRequestedAt: requestedAt, contextApiKey: null } }),
    prisma.mcpOAuthToken.updateMany({ where: { workspaceId, revokedAt: null }, data: { revokedAt: now } }),
  ])
  return { requestedAt: requestedAt.toISOString(), purgeAt: purgeDate(requestedAt).toISOString() }
}

/** Claude has to be connected again after a cancel: the tokens stay revoked. */
export async function cancelAccountDeletion(workspaceId: string): Promise<void> {
  await prisma.workspace.update({ where: { id: workspaceId }, data: { deletionRequestedAt: null } })
}

async function revokeGoogleToken(token: string): Promise<void> {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined)
}

/** Purges every account whose grace period is over. Returns how many. */
export async function purgeDueAccounts(now = new Date(), graceDays = deletionGraceDays()): Promise<{ purged: number }> {
  const cutoff = new Date(now.getTime() - graceDays * DAY_MS)
  const due = await prisma.workspace.findMany({
    where: { deletionRequestedAt: { not: null, lte: cutoff } },
    select: { id: true, userId: true, user: { select: { email: true, accounts: { select: { provider: true, refresh_token: true, access_token: true } } } } },
  })
  let purged = 0
  for (const w of due) {
    for (const a of w.user.accounts) {
      const token = a.provider === "google" ? (a.refresh_token ?? a.access_token) : null
      if (token) await revokeGoogleToken(token)
    }
    const email = (w.user.email ?? "").trim().toLowerCase()
    await prisma.$transaction([
      ...(email ? [prisma.waitlistEntry.deleteMany({ where: { email } })] : []),
      prisma.user.delete({ where: { id: w.userId } }),
    ])
    purged++
  }
  return { purged }
}
