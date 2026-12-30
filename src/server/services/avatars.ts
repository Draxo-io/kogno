/**
 * Avatars service (PPL-01): finds a real photo for people who have none.
 *
 * Order: Google Contacts (written by the sync, never replaced here) → a real
 * Gravatar (d=404) → unavatar from the social handles → the company logo of a
 * work email. Nothing found: no URL, and the UI shows the two initials.
 * A photo set by hand (MANUAL) is never touched.
 *
 * Writing the photo back to Google Contacts happens only when the user asks
 * (savePhotoToGoogle, a button on the person page) and needs the `contacts`
 * scope, granted separately (Settings → Integrations → Google).
 */

import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { getGoogleAccount, googleFetch } from "@/lib/google-token"
import { hasFeatureScopes } from "@/lib/google-scopes"
import { avatarCandidates, isAutomaticSource, isTrustedPhotoHost, type AvatarCandidate, type AvatarSource } from "@/lib/avatar-sources"
import { invalid, notFound, ServiceError } from "./errors"

/** A person is looked up again after this long (a new Gravatar, a new handle…). */
export const AVATAR_RECHECK_DAYS = 30
export const AVATAR_BATCH_MAX = 40
const LOOKUP_TIMEOUT_MS = 3000
/** People looked up at the same time by the batch (each tries its candidates in order). */
export const AVATAR_CONCURRENCY = 8

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

/** Whether the URL answers with an image (a 404 or a non-image means "no photo"). */
async function hasImage(url: string, fetcher: Fetcher): Promise<boolean> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), LOOKUP_TIMEOUT_MS)
  try {
    const res = await fetcher(url, { method: "GET", redirect: "follow", signal: ctrl.signal })
    const type = res.headers.get("content-type") ?? ""
    // Drain the body: only the status and type matter.
    await res.arrayBuffer().catch(() => undefined)
    return res.ok && type.startsWith("image/")
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** The first candidate that has a real image, or null. */
export async function findAvatar(candidates: AvatarCandidate[], fetcher: Fetcher = fetch): Promise<AvatarCandidate | null> {
  for (const c of candidates) {
    if (await hasImage(c.url, fetcher)) return c
  }
  return null
}

const personSelect = {
  id: true, workspaceId: true, name: true, email: true, emails: true, twitter: true, instagram: true,
  avatarUrl: true, avatarSource: true, archivedAt: true,
} as const

type PersonRow = { id: string; workspaceId: string; name: string; email: string | null; emails: unknown; twitter: string | null; instagram: string | null; avatarUrl: string | null; avatarSource: string | null }

async function resolveOne(p: PersonRow, fetcher: Fetcher): Promise<{ avatarUrl: string | null; avatarSource: AvatarSource | null; changed: boolean }> {
  // A Google photo, or one set by hand, stays. A legacy URL with no source
  // that is not a Gravatar (pasted before sources existed) counts as manual.
  if (!isAutomaticSource(p.avatarSource) || (!p.avatarSource && p.avatarUrl && !/gravatar\.com/.test(p.avatarUrl))) {
    const source = (p.avatarSource as AvatarSource | null) ?? "MANUAL"
    await prisma.person.updateMany({ where: { id: p.id, workspaceId: p.workspaceId }, data: { avatarSource: source, avatarCheckedAt: new Date() } })
    return { avatarUrl: p.avatarUrl, avatarSource: source, changed: !p.avatarSource }
  }
  const found = await findAvatar(avatarCandidates(p), fetcher)
  const avatarUrl = found?.url ?? null
  const avatarSource = found?.source ?? null
  await prisma.person.updateMany({
    where: { id: p.id, workspaceId: p.workspaceId },
    data: { avatarUrl, avatarSource, avatarCheckedAt: new Date() },
  })
  const changed = avatarUrl !== p.avatarUrl || avatarSource !== p.avatarSource
  if (changed) {
    await logJournalEntry(p.workspaceId, "EDITED", "PERSON", p.id, { name: p.name, action: "avatar", source: avatarSource })
  }
  return { avatarUrl, avatarSource, changed }
}

/** "Find photo" on the person page: looks this person up now. */
export async function resolvePersonAvatar(workspaceId: string, personId: string, fetcher: Fetcher = fetch) {
  const p = await prisma.person.findFirst({ where: { id: personId, workspaceId }, select: personSelect })
  if (!p) throw notFound()
  return resolveOne(p, fetcher)
}

/**
 * The avatar job (GET /api/cron/resolve-avatars, and "Find photos now" in
 * Settings for one workspace): people never looked up, or
 * looked up more than AVATAR_RECHECK_DAYS ago without a photo, in every
 * workspace (like the embedding job). Google / manual photos are skipped.
 */
export async function resolvePendingAvatars(
  { limit = AVATAR_BATCH_MAX, workspaceId }: { limit?: number; workspaceId?: string } = {},
  fetcher: Fetcher = fetch,
) {
  const stale = new Date(Date.now() - AVATAR_RECHECK_DAYS * 24 * 60 * 60 * 1000)
  const people = await prisma.person.findMany({
    where: {
      // The cron runs for every workspace; "Find photos now" for one.
      ...(workspaceId && { workspaceId }),
      archivedAt: null,
      OR: [
        { avatarCheckedAt: null, OR: [{ avatarSource: null }, { avatarSource: { in: ["GRAVATAR", "UNAVATAR", "LOGO"] } }] },
        { avatarCheckedAt: { lt: stale }, avatarUrl: null },
      ],
    },
    select: personSelect,
    orderBy: [{ avatarCheckedAt: { sort: "asc", nulls: "first" } }, { updatedAt: "desc" }],
    take: Math.min(Math.max(1, limit), 200),
  })
  let found = 0
  let cleared = 0
  let next = 0
  // A small pool: a slow host never holds the whole batch.
  const worker = async () => {
    while (next < people.length) {
      const p = people[next++]
      const r = await resolveOne(p, fetcher).catch(() => null)
      if (!r) continue
      if (r.avatarUrl && r.changed) found++
      if (!r.avatarUrl && p.avatarUrl) cleared++
    }
  }
  await Promise.all(Array.from({ length: Math.min(AVATAR_CONCURRENCY, people.length) }, worker))
  return { checked: people.length, found, cleared }
}

/** A photo chosen by hand (a pasted image link): kept as MANUAL, never replaced automatically. */
export async function setManualAvatar(workspaceId: string, personId: string, url: string | null) {
  const p = await prisma.person.findFirst({ where: { id: personId, workspaceId }, select: { id: true, name: true } })
  if (!p) throw notFound()
  if (url !== null && !/^https:\/\//i.test(url.trim())) throw invalid("The photo must be an https:// image link")
  const row = await prisma.person.update({
    where: { id: personId },
    data: url ? { avatarUrl: url.trim(), avatarSource: "MANUAL", avatarCheckedAt: new Date() } : { avatarUrl: null, avatarSource: null, avatarCheckedAt: null },
  })
  await logJournalEntry(workspaceId, "EDITED", "PERSON", personId, { name: p.name, action: "avatar", source: url ? "MANUAL" : null })
  return row
}

export class GooglePhotoError extends ServiceError {
  constructor(public code: "no_contact" | "no_photo" | "scope_missing" | "no_token" | "untrusted" | "too_large" | "api_error", message: string) {
    super(code === "scope_missing" || code === "no_token" ? 403 : 400, message, { code })
  }
}

const MAX_PHOTO_BYTES = 2 * 1024 * 1024

/**
 * PPL-01, only on an explicit click: copies the person's photo to their
 * Google contact (People API updateContactPhoto), so it shows on the phone
 * when they call. Needs the `contacts` scope (asked separately).
 */
export async function savePhotoToGoogle(workspaceId: string, personId: string, fetcher: Fetcher = fetch) {
  const p = await prisma.person.findFirst({
    where: { id: personId, workspaceId },
    select: { id: true, name: true, avatarUrl: true, avatarSource: true, googleContactId: true, workspace: { select: { userId: true } } },
  })
  if (!p) throw notFound()
  if (!p.googleContactId || !p.googleContactId.startsWith("people/")) throw new GooglePhotoError("no_contact", "This person isn't linked to a Google contact. Sync contacts first.")
  if (!p.avatarUrl) throw new GooglePhotoError("no_photo", "There is no photo to save.")
  if (p.avatarSource === "GOOGLE") throw new GooglePhotoError("no_photo", "This photo already comes from Google Contacts.")
  if (!isTrustedPhotoHost(p.avatarUrl)) throw new GooglePhotoError("untrusted", "Only photos found by Kogno (Gravatar, unavatar) can be copied to Google.")

  const userId = p.workspace.userId
  const account = await getGoogleAccount(userId)
  if (!account) throw new GooglePhotoError("no_token", "Google is not connected.")
  if (!hasFeatureScopes("contactsWrite", account.scope)) throw new GooglePhotoError("scope_missing", "Kogno doesn't have permission to change your Google contacts yet.")

  const img = await fetcher(p.avatarUrl, { redirect: "follow" })
  const type = img.headers.get("content-type") ?? ""
  if (!img.ok || !type.startsWith("image/")) throw new GooglePhotoError("no_photo", "The photo could not be downloaded.")
  const bytes = Buffer.from(await img.arrayBuffer())
  if (bytes.length > MAX_PHOTO_BYTES) throw new GooglePhotoError("too_large", "The photo is too large for Google Contacts.")

  const res = await googleFetch(userId, `https://people.googleapis.com/v1/${p.googleContactId}:updateContactPhoto`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ photoBytes: bytes.toString("base64"), personFields: "photos" }),
  }, { account })
  if (!res) throw new GooglePhotoError("no_token", "Google is not connected.")
  if (res.status === 403) throw new GooglePhotoError("scope_missing", "Kogno doesn't have permission to change your Google contacts yet.")
  if (!res.ok) throw new GooglePhotoError("api_error", `Google Contacts error (${res.status})`)

  await logJournalEntry(workspaceId, "EDITED", "PERSON", personId, { name: p.name, action: "photo_saved_to_google" })
  return { saved: true }
}
