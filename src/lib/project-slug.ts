/**
 * project-slug.ts
 * UNI-01: the stable identity of a project ("acme/geral"), and the Unicode
 * NFC rule for comparing names and paths (UNI-08: a "ç" typed in two
 * different Unicode forms must never become two projects).
 *
 * Same rule as the backfill in prisma/migrations/20261011000001_project_slug.
 * Pure module: safe for tests and client code.
 */

export const SLUG_PART_MAX = 60

/** NFC form of a name or path (null-safe). */
export function nfc(value: string): string {
  return value.normalize("NFC")
}

/** Case-insensitive, NFC-normalised comparison key for names. */
export function nameKey(value: string): string {
  return nfc(value).trim().toLocaleLowerCase()
}

/** "Educação / Marta" → "educacao-marta"; empty → "project". */
export function slugPart(name: string): string {
  const part = nfc(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_PART_MAX)
    .replace(/-+$/g, "")
  return part || "project"
}

/** The slug a project would get: "group/name" for a sub-project, "name" otherwise. */
export function baseSlug(name: string, parentSlug?: string | null): string {
  const part = slugPart(name)
  const group = parentSlug ? parentSlug.split("/")[0] : null
  return group ? `${group}/${part}` : part
}

/** The first of base, base-2, base-3… that `taken` does not hold. */
export function uniqueSlug(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const cand = `${base}-${n}`
    if (!taken.has(cand)) return cand
  }
}

/** A slug as typed by an agent ("Acme/Geral ") → canonical form, or null when it can't be one. */
export function normaliseSlug(value: string): string | null {
  const parts = nfc(value).trim().split("/").map((p) => p.trim()).filter(Boolean)
  if (parts.length === 0 || parts.length > 2) return null
  return parts.map(slugPart).join("/")
}

/** "@Acme.PT", "https://www.acme.pt/x" → "acme.pt"; not a domain → null. */
export function normaliseEmailDomain(value: string): string | null {
  let v = nfc(value).trim().toLowerCase()
  v = v.replace(/^mailto:/, "").replace(/^[^@]*@/, "").replace(/^https?:\/\//, "").replace(/^www\./, "")
  v = v.split(/[/?#\s]/)[0].replace(/\.$/, "")
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(v) ? v : null
}

/** Unique, valid domains in the given order. */
export function normaliseEmailDomains(values: string[]): string[] {
  const out: string[] = []
  for (const v of values) {
    const d = normaliseEmailDomain(v)
    if (d && !out.includes(d)) out.push(d)
  }
  return out
}

/** A Drive / local folder name for a project: no "/", "\\" or ":" (Drive for desktop maps them), spaces collapsed, NFC. */
export function safeFolderName(name: string): string {
  return nfc(name).replace(/[/\\:]+/g, "-").replace(/\s+/g, " ").trim() || "Project"
}
