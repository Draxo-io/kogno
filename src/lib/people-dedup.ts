/**
 * people-dedup.ts
 *
 * Deduplication utilities for Person records.
 *
 * The one implementation of the person duplicate rule. Every path that
 * creates a person (REST API, MCP via the internal API, Google sync, email
 * lookup) goes through src/server/services/people.ts, which calls this.
 *
 * Rules (NOT-07, decided 2026-10-05):
 *  1. HARD BLOCK — same email (case-insensitive): return existing, never create
 *  2. HARD BLOCK — same phone (last 9 digits): return existing, never create
 *  3. SOFT SUGGEST — a name conflict is raised only when the normalised full
 *     names are identical, or their Dice similarity is ≥ 0.80. A one-word
 *     contact contained in the new name ("Fernando" vs "Fernando Matos") is no
 *     longer a conflict.
 */

import { prisma } from "@/lib/prisma"

/** Strip accents, lowercase, collapse whitespace */
export function normaliseName(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
}

/** Keep only digits */
export function normalisePhone(s: string): string {
  return s.replace(/\D/g, "")
}

/**
 * Comparison key for a phone: its last 9 digits. The same number is stored as
 * "+55 11 99973-6922", "+5511999736922" or "11 99973-6922" depending on where
 * it came from; the subscriber digits are what stays the same.
 */
export function phoneKey(s: string | null | undefined): string | null {
  const d = normalisePhone(s ?? "")
  return d.length >= 9 ? d.slice(-9) : null
}

type ContactLike = { email?: string | null; phone?: string | null; emails?: unknown; phones?: unknown }

function listValues(v: unknown): string[] {
  return Array.isArray(v)
    ? (v as { value?: unknown }[]).map((c) => (typeof c?.value === "string" ? c.value : "")).filter(Boolean)
    : []
}

/** Every email of a person, primary and secondary, lowercased. */
export function emailKeys(p: ContactLike): string[] {
  return [p.email ?? "", ...listValues(p.emails)].map((e) => e.trim().toLowerCase()).filter(Boolean)
}

/** Every phone key of a person, primary and secondary. */
export function phoneKeys(p: ContactLike): string[] {
  return [p.phone ?? "", ...listValues(p.phones)].map(phoneKey).filter((k): k is string => !!k)
}

/**
 * People that share an email, a phone or an identical name with someone else.
 * Returns id → ids of the others. Linear in the number of people.
 */
export function exactDuplicateIndex<T extends ContactLike & { id: string; name: string }>(people: T[]): Map<string, Set<string>> {
  const buckets = new Map<string, string[]>()
  const add = (key: string, id: string) => {
    const list = buckets.get(key)
    if (list) { if (!list.includes(id)) list.push(id) } else buckets.set(key, [id])
  }
  for (const p of people) {
    for (const e of emailKeys(p)) add(`e:${e}`, p.id)
    for (const k of phoneKeys(p)) add(`p:${k}`, p.id)
    const n = normaliseName(p.name)
    if (n.length >= 3) add(`n:${n}`, p.id)
  }
  const out = new Map<string, Set<string>>()
  for (const ids of buckets.values()) {
    if (ids.length < 2) continue
    for (const id of ids) {
      const set = out.get(id) ?? new Set<string>()
      for (const other of ids) if (other !== id) set.add(other)
      out.set(id, set)
    }
  }
  return out
}

/**
 * Dice-coefficient similarity between two normalised strings.
 * Returns a value between 0 (no overlap) and 1 (identical).
 */
export function diceSimilarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0

  const bigrams = (str: string) => {
    const set = new Map<string, number>()
    for (let i = 0; i < str.length - 1; i++) {
      const bg = str.slice(i, i + 2)
      set.set(bg, (set.get(bg) ?? 0) + 1)
    }
    return set
  }

  const aMap = bigrams(a)
  const bMap = bigrams(b)
  let intersection = 0

  for (const [bg, count] of aMap) {
    const bCount = bMap.get(bg) ?? 0
    intersection += Math.min(count, bCount)
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1))
}

/** Minimum Dice similarity (on the full normalised name) to consider names "suspiciously similar" */
export const NAME_SIMILARITY_THRESHOLD = 0.80

/**
 * How a proposed name relates to an existing one (NOT-07).
 * "exact": identical once normalised; "similar": Dice ≥ 0.80 on the full name;
 * null: no conflict. Containment alone ("Fernando" ⊂ "Fernando Matos") is not a conflict.
 */
export function nameConflict(newName: string, existingName: string): "exact" | "similar" | null {
  const a = normaliseName(newName)
  const b = normaliseName(existingName)
  if (a.length < 3 || b.length === 0) return null
  if (a === b) return "exact"
  return diceSimilarity(a, b) >= NAME_SIMILARITY_THRESHOLD ? "similar" : null
}

export type DedupCandidate = { id: string; name: string; email: string | null; exact: boolean }

export type DedupResult =
  | { type: "email_duplicate"; existing: { id: string; name: string; email: string | null } }
  | { type: "phone_duplicate"; existing: { id: string; name: string; email: string | null } }
  | { type: "name_conflict"; candidates: DedupCandidate[] }
  | { type: "ok" }

/**
 * Check whether creating a person with the given attributes would produce a
 * duplicate. Call this before prisma.person.create().
 *
 * @param workspaceId  The current workspace
 * @param name         Proposed person name (already trimmed)
 * @param email        Optional email (will be normalised internally)
 * @param phone        Optional phone (will be normalised internally)
 */
export async function checkPersonDuplicate(
  workspaceId: string,
  name: string,
  email?: string | null,
  phone?: string | null,
): Promise<DedupResult> {
  // ── 1. Email hard-block ────────────────────────────────────────────────────
  if (email?.trim()) {
    const normEmail = email.trim().toLowerCase()
    const byEmail = await prisma.person.findFirst({
      where: {
        workspaceId,
        archivedAt: null,
        email: { equals: normEmail, mode: "insensitive" },
      },
      select: { id: true, name: true, email: true },
    })
    if (byEmail) return { type: "email_duplicate", existing: byEmail }
  }

  // ── 2. Phone hard-block ────────────────────────────────────────────────────
  // Compared on the last 9 digits, so "+55 11 99973-6922" and "11999736922"
  // count as the same number; secondary phones are checked too.
  const newPhoneKey = phoneKey(phone)
  if (newPhoneKey) {
    const candidates = await prisma.person.findMany({
      where: { workspaceId, archivedAt: null },
      select: { id: true, name: true, email: true, phone: true, phones: true },
    })
    const byPhone = candidates.find((p) => phoneKeys(p).includes(newPhoneKey))
    if (byPhone) {
      return {
        type: "phone_duplicate",
        existing: { id: byPhone.id, name: byPhone.name, email: byPhone.email },
      }
    }
  }

  // ── 3. Name soft-suggest (full name only) ──────────────────────────────────
  if (normaliseName(name).length >= 3) {
    // Fetch only active people — in-process similarity is fast enough for
    // typical workspace sizes (hundreds to low thousands of contacts).
    const all = await prisma.person.findMany({
      where: { workspaceId, archivedAt: null },
      select: { id: true, name: true, email: true },
    })

    const similar: DedupCandidate[] = []
    for (const p of all) {
      const kind = nameConflict(name, p.name)
      if (kind) similar.push({ ...p, exact: kind === "exact" })
    }
    similar.sort((a, b) => Number(b.exact) - Number(a.exact))

    if (similar.length > 0) {
      return { type: "name_conflict", candidates: similar }
    }
  }

  return { type: "ok" }
}
