/**
 * avatar-sources.ts
 * PPL-01: where a person's photo can come from, in order — Google Contacts,
 * a real Gravatar (asked with d=404, kept only when there is one), unavatar
 * (open source, can be self-hosted: UNAVATAR_URL) from the person's social
 * handles, and the company logo for a work email. No photo: the UI shows two
 * initials on a fixed colour. WhatsApp and LinkedIn are never used (spec).
 *
 * Pure module (no network): the URLs and the rules. src/server/services/avatars.ts
 * does the lookups.
 */

import { createHash } from "crypto"

export type AvatarSource = "GOOGLE" | "GRAVATAR" | "UNAVATAR" | "LOGO" | "MANUAL"
export const AVATAR_SOURCES: AvatarSource[] = ["GOOGLE", "GRAVATAR", "UNAVATAR", "LOGO", "MANUAL"]

/** Sources the automatic lookup may replace (never Google's photo nor one set by hand). */
export function isAutomaticSource(source: string | null | undefined): boolean {
  return !source || source === "GRAVATAR" || source === "UNAVATAR" || source === "LOGO"
}

export const DEFAULT_UNAVATAR_URL = "https://unavatar.io"

export function unavatarBase(env: string | undefined = process.env.UNAVATAR_URL): string {
  const v = (env ?? "").trim().replace(/\/+$/, "")
  return /^https?:\/\//.test(v) ? v : DEFAULT_UNAVATAR_URL
}

/** Gravatar for an email, with d=404: no real photo → 404, never the generic silhouette. */
export function gravatarUrl(email: string, size = 200): string {
  const hash = createHash("md5").update(email.trim().toLowerCase()).digest("hex")
  return `https://www.gravatar.com/avatar/${hash}?d=404&s=${size}`
}

/** "@ana", "https://x.com/ana", "instagram.com/ana/" → "ana"; anything else → null. */
export function socialHandle(value: string | null | undefined): string | null {
  if (!value) return null
  let v = value.trim()
  if (!v) return null
  try {
    if (/^https?:\/\//i.test(v) || /^[\w.-]+\.(com|net|org|me)\//i.test(v)) {
      const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`)
      v = u.pathname.split("/").filter(Boolean)[0] ?? ""
    }
  } catch {
    return null
  }
  v = v.replace(/^@/, "")
  return /^[A-Za-z0-9_.]{1,40}$/.test(v) ? v : null
}

/** Free / personal mail providers: their logo is not the person's company. */
export const PERSONAL_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.pt", "outlook.com", "outlook.pt", "live.com", "msn.com",
  "yahoo.com", "yahoo.com.br", "ymail.com", "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com",
  "gmx.com", "gmx.net", "mail.com", "sapo.pt", "clix.pt", "netcabo.pt", "iol.pt", "uol.com.br", "bol.com.br", "terra.com.br",
  "zoho.com", "yandex.com", "hey.com", "fastmail.com", "tutanota.com", "pm.me",
])

/** The company domain of an email ("ana@lawfirm.example" → "lawfirm.example"), or null for a personal address. */
export function companyDomain(email: string | null | undefined): string | null {
  const d = email?.trim().toLowerCase().split("@")[1]
  if (!d || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return null
  return PERSONAL_EMAIL_DOMAINS.has(d) ? null : d
}

export interface AvatarCandidate {
  source: AvatarSource
  url: string
}

/**
 * The lookups to try, in order, for a person without a Google or manual photo.
 * unavatar URLs carry fallback=false, so a miss is a 404 (no generated image).
 */
export function avatarCandidates(
  person: { email?: string | null; emails?: unknown; twitter?: string | null; instagram?: string | null },
  base: string = unavatarBase(),
): AvatarCandidate[] {
  const emails = [person.email, ...(Array.isArray(person.emails) ? person.emails.map((e) => (e as { value?: string })?.value) : [])]
    .filter((e): e is string => typeof e === "string" && e.includes("@"))
    .map((e) => e.trim().toLowerCase())
  const unique = [...new Set(emails)].slice(0, 3)
  const out: AvatarCandidate[] = unique.map((e) => ({ source: "GRAVATAR" as const, url: gravatarUrl(e) }))
  const x = socialHandle(person.twitter)
  if (x) out.push({ source: "UNAVATAR", url: `${base}/x/${encodeURIComponent(x)}?fallback=false` })
  const ig = socialHandle(person.instagram)
  if (ig) out.push({ source: "UNAVATAR", url: `${base}/instagram/${encodeURIComponent(ig)}?fallback=false` })
  const domains = [...new Set(unique.map(companyDomain).filter((d): d is string => !!d))]
  for (const d of domains.slice(0, 2)) out.push({ source: "LOGO", url: `${base}/${encodeURIComponent(d)}?fallback=false` })
  return out
}

/** Google's primary real photo — not the generated letter placeholder (`default: true`). */
export function googlePhotoUrl(photos: { url?: string; default?: boolean; metadata?: { primary?: boolean } }[] | undefined | null): string | null {
  const real = (photos ?? []).filter((p) => p.url && !p.default)
  return (real.find((p) => p.metadata?.primary) ?? real[0])?.url ?? null
}

/** Hosts a stored photo may be downloaded from (to copy it to Google Contacts). */
export function isTrustedPhotoHost(url: string, base: string = unavatarBase()): boolean {
  let u: URL
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== "https:") return false
  const host = u.hostname.toLowerCase()
  let baseHost = ""
  try { baseHost = new URL(base).hostname.toLowerCase() } catch { /* default only */ }
  return /(^|\.)gravatar\.com$/.test(host) || host.endsWith(".googleusercontent.com") || host === "unavatar.io" || (!!baseHost && host === baseHost)
}
