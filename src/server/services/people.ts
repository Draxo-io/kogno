/**
 * People service — the one write path for Person (AUD-22, AUD-23).
 *
 * Used by the REST routes, the MCP server (through the internal API), the
 * Google sync and the email lookup. Duplicate rules live in
 * src/lib/people-dedup.ts (NOT-07).
 *
 * Not journaled: the EntityType enum has no PERSON value yet (AUD-21).
 *
 * PPL-01: a new person's photo is not guessed here any more (a blind Gravatar
 * looked like a photo when there was none). The avatar job
 * (services/avatars.ts) looks it up; a photo given on create keeps its source.
 */

import type { CreatedVia } from "@/lib/created-via"
import { createHash } from "crypto"
import { prisma } from "@/lib/prisma"
import { checkPersonDuplicate, normaliseName, type DedupCandidate } from "@/lib/people-dedup"
import type { Db } from "./db"
import { notFound } from "./errors"

// ─── Small shared helpers ──────────────────────────────────

/** Where a photo given on create came from: Google's servers, or by hand. */
export function sourceOfGivenAvatar(url: string | null | undefined): "GOOGLE" | "MANUAL" | null {
  if (!url) return null
  return /googleusercontent\.com/.test(url) ? "GOOGLE" : "MANUAL"
}

/** "joao.silva@x.pt" → "Joao Silva" */
export function nameFromEmail(email: string): string {
  return email
    .trim()
    .split("@")[0]
    .replace(/[._+-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
}

/** First three letters of the name (accents stripped), padded with X. */
export function threeLetterBase(name: string): string {
  const cleaned = name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z]/g, "").toUpperCase()
  return cleaned.length >= 3 ? cleaned.slice(0, 3) : cleaned.padEnd(3, "X")
}

/**
 * A three-letter code not used in the workspace (archived people included —
 * the unique index covers them): "ANA", then "AN1", "AN2", …
 * `taken` lets bulk imports reserve codes without a query per person.
 */
export async function uniqueThreeLetterCode(workspaceId: string, name: string, taken?: Set<string>, db: Db = prisma): Promise<string> {
  const base = threeLetterBase(name)
  const used = taken ?? new Set(
    (await db.person.findMany({
      where: { workspaceId, threeLetterCode: { startsWith: base.slice(0, 2) } },
      select: { threeLetterCode: true },
    })).map((p) => p.threeLetterCode),
  )
  if (!used.has(base)) return base
  for (let i = 1; i <= 99; i++) {
    const code = base.slice(0, 2) + i.toString()
    if (!used.has(code)) return code
  }
  // 100+ people sharing two initials: fall back to a hash-derived code.
  for (let salt = 0; salt < 1000; salt++) {
    const code = createHash("md5").update(`${name}:${salt}`).digest("hex").slice(0, 3).toUpperCase()
    if (!used.has(code)) return code
  }
  throw new Error("Could not generate unique code")
}

/** People linked to a note become "active" contacts (isFavorite). */
export async function promotePeople(workspaceId: string, personIds: string[], db: Db = prisma): Promise<void> {
  if (personIds.length === 0) return
  await db.person.updateMany({ where: { id: { in: personIds }, workspaceId }, data: { isFavorite: true } })
}

// ─── Create ────────────────────────────────────────────────

export interface PersonInput {
  name?: string | null
  email?: string | null
  phone?: string | null
  company?: string | null
  title?: string | null
  bio?: string | null
  linkedin?: string | null
  twitter?: string | null
  instagram?: string | null
  facebook?: string | null
  emails?: unknown
  phones?: unknown
  avatarUrl?: string | null
  /** How it was created (APP default; MCP shows a badge). */
  createdVia?: CreatedVia
}

type PersonRow = Awaited<ReturnType<typeof prisma.person.create>>

export type CreatePersonResult =
  | { status: "created"; person: PersonRow; similar: DedupCandidate[] }
  | { status: "existing"; person: PersonRow; matchedBy: "email" | "phone" | "name" }
  | { status: "name_conflict"; candidates: DedupCandidate[] }

/**
 * Creates a person unless the duplicate rule says it already exists.
 *
 * - Same email or phone: always returns the existing person.
 * - Name conflict (identical or Dice ≥ 0.8 on the full name):
 *   `onNameConflict: "ask"` (default) returns the candidates; `"reuseExact"`
 *   returns the identically-named person and creates despite mere similarity;
 *   `"create"` (the user confirmed, ?force=1) creates anyway.
 */
export async function createPerson(
  workspaceId: string,
  input: PersonInput,
  opts: { onNameConflict?: "ask" | "reuseExact" | "create" } = {},
): Promise<CreatePersonResult> {
  const email = input.email?.trim() || null
  const phone = input.phone?.trim() || null
  const name = input.name?.trim() || (email ? nameFromEmail(email) : null) || phone || "Unknown"
  const policy = opts.onNameConflict ?? "ask"

  const dedup = await checkPersonDuplicate(workspaceId, name, email, phone)
  if (dedup.type === "email_duplicate" || dedup.type === "phone_duplicate") {
    const existing = await prisma.person.findFirst({ where: { id: dedup.existing.id, workspaceId } })
    if (existing) return { status: "existing", person: existing, matchedBy: dedup.type === "email_duplicate" ? "email" : "phone" }
  }

  let similar: DedupCandidate[] = []
  if (dedup.type === "name_conflict") {
    if (policy === "ask") return { status: "name_conflict", candidates: dedup.candidates }
    if (policy === "reuseExact") {
      const exact = dedup.candidates.find((c) => c.exact)
      if (exact) {
        const existing = await prisma.person.findFirst({ where: { id: exact.id, workspaceId } })
        if (existing) return { status: "existing", person: existing, matchedBy: "name" }
      }
    }
    similar = dedup.candidates
  }

  const person = await prisma.person.create({
    data: {
      workspaceId,
      name,
      email,
      phone,
      company: input.company ?? null,
      title: input.title ?? null,
      bio: input.bio ?? null,
      linkedin: input.linkedin ?? null,
      twitter: input.twitter ?? null,
      instagram: input.instagram ?? null,
      facebook: input.facebook ?? null,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...(input.emails !== undefined && { emails: input.emails as any }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...(input.phones !== undefined && { phones: input.phones as any }),
      threeLetterCode: await uniqueThreeLetterCode(workspaceId, name),
      avatarUrl: input.avatarUrl ?? null,
      avatarSource: sourceOfGivenAvatar(input.avatarUrl),
      createdVia: input.createdVia ?? "APP",
    },
  })
  return { status: "created", person, similar }
}

/**
 * The person with this email (archived ones included), or a new one created
 * from it. `enrich` is called only for a new person and returns what a
 * contacts lookup found (name, phone, …).
 */
export async function findOrCreatePersonByEmail(
  workspaceId: string,
  email: string,
  enrich: () => Promise<{ name?: string; phone?: string; company?: string; title?: string; avatarUrl?: string }> = async () => ({}),
): Promise<{ person: PersonRow; created: boolean }> {
  const normalized = email.trim().toLowerCase()
  const existing = await prisma.person.findFirst({
    where: { workspaceId, email: { equals: normalized, mode: "insensitive" } },
  })
  if (existing) return { person: existing, created: false }

  // An email is a hard identity: a similar name never blocks it.
  const info = await enrich().catch(() => ({} as Awaited<ReturnType<typeof enrich>>))
  const res = await createPerson(
    workspaceId,
    { name: info.name, email: normalized, phone: info.phone, company: info.company, title: info.title, avatarUrl: info.avatarUrl },
    { onNameConflict: "create" },
  )
  if (res.status === "name_conflict") throw new Error("unreachable")
  return { person: res.person, created: res.status === "created" }
}

// ─── Update / archive ──────────────────────────────────────

export interface PersonUpdate extends PersonInput {
  googleContactId?: string | null
  archivedAt?: null
}

export async function updatePerson(workspaceId: string, id: string, body: PersonUpdate): Promise<PersonRow> {
  const existing = await prisma.person.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()

  // PPL-01: a new email or handle → the avatar job looks again, unless the
  // photo comes from Google or was set by hand.
  const lookupChanged =
    (body.email !== undefined && body.email !== existing.email) ||
    (body.twitter !== undefined && body.twitter !== existing.twitter) ||
    (body.instagram !== undefined && body.instagram !== existing.instagram)
  const automatic = !existing.avatarSource || ["GRAVATAR", "UNAVATAR", "LOGO"].includes(existing.avatarSource)
  const recheckAvatar = lookupChanged && automatic && body.avatarUrl === undefined

  return prisma.person.update({
    where: { id },
    data: {
      ...(body.name !== undefined && body.name !== null && { name: body.name }),
      ...(body.email !== undefined && { email: body.email }),
      ...(body.phone !== undefined && { phone: body.phone }),
      ...(body.company !== undefined && { company: body.company }),
      ...(body.title !== undefined && { title: body.title }),
      ...(body.bio !== undefined && { bio: body.bio }),
      ...(body.linkedin !== undefined && { linkedin: body.linkedin }),
      ...(body.twitter !== undefined && { twitter: body.twitter }),
      ...(body.instagram !== undefined && { instagram: body.instagram }),
      ...(body.facebook !== undefined && { facebook: body.facebook }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...(body.emails !== undefined && { emails: body.emails as any }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ...(body.phones !== undefined && { phones: body.phones as any }),
      ...(body.avatarUrl !== undefined && {
        avatarUrl: body.avatarUrl,
        avatarSource: sourceOfGivenAvatar(body.avatarUrl),
        avatarCheckedAt: body.avatarUrl ? new Date() : null,
      }),
      ...(body.googleContactId !== undefined && { googleContactId: body.googleContactId }),
      ...(recheckAvatar && { avatarCheckedAt: null }),
      ...(body.archivedAt === null && { archivedAt: null }),
    },
  })
}

export async function archivePerson(workspaceId: string, id: string): Promise<PersonRow> {
  const existing = await prisma.person.findFirst({ where: { id, workspaceId }, select: { id: true } })
  if (!existing) throw notFound()
  return prisma.person.update({ where: { id }, data: { archivedAt: new Date() } })
}

// ─── Name resolution (linking by name, used by the MCP tools) ─────

export type NameResolution = { pick: { id: string; name: string } | null; candidates: string[] }

/**
 * Resolves a typed name to one active person: an exact full name or
 * three-letter code wins, then a single partial match. Several partial
 * matches are reported, never guessed. Unknown people are never created.
 */
export async function resolvePersonByName(workspaceId: string, raw: string): Promise<NameResolution> {
  const name = raw.trim()
  if (!name) return { pick: null, candidates: [] }
  const people = await prisma.person.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true, name: true, threeLetterCode: true },
  })
  const q = name.toLowerCase()
  const rows = people
    .filter((p) => p.name.toLowerCase().includes(q) || p.threeLetterCode.toUpperCase() === name.toUpperCase())
    .map((p) => ({ ...p, exact: p.name.trim().toLowerCase() === q || p.threeLetterCode.toUpperCase() === name.toUpperCase() }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.name.localeCompare(b.name))
    .slice(0, 6)
  const exact = rows.filter((r) => r.exact)
  const pick = exact.length === 1 ? exact[0] : exact.length === 0 && rows.length === 1 ? rows[0] : null
  return { pick: pick ? { id: pick.id, name: pick.name } : null, candidates: rows.map((r) => r.name) }
}

/** Normalised-name key, re-exported for bulk imports that index people in memory. */
export const personNameKey = normaliseName
