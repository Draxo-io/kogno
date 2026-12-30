/**
 * project-router.ts
 * UNI-04 / UNI-05: which project a new thing belongs to. One rule set, used by
 * the meeting import (Gemini), the calendar candidates, quick capture, the
 * MCP write tools and resolve_project / the Claude Code hook.
 *
 * Rules, in order — the first that names exactly one project wins:
 *   1. explicit       the caller named the project (id, slug, name or alias)
 *   2. folder         a path / link / Drive id matches a project resource
 *                     (.kogno.json is read by the caller and is explicit)
 *   3. series         NOT-05: the last reviewed note of the recurring event
 *                     (a decision the user already confirmed, so it keeps
 *                     beating the people rules, as before UNI-04)
 *   4. email domain   an attendee's domain is in a project's emailDomains
 *   5. people         the people involved are members of one project
 *   6. review         none of the above is certain → the caller asks (NOT-06)
 *
 * A rule that finds several projects narrows the next rules to those (two
 * Acme sub-projects share acme.pt; the attendees then decide). Names
 * and paths are compared in Unicode NFC (UNI-08).
 *
 * Pure module: no database, safe for tests and client code.
 */

import { nameKey, nfc } from "./project-slug"
import { driveFolderId } from "./project-resources"

export type RouteRule = "explicit" | "folder" | "series" | "email_domain" | "people" | "review"

export interface IndexResource {
  type: string
  url: string | null
  value: string | null
  externalId: string | null
  label?: string | null
}

export interface IndexProject {
  id: string
  name: string
  slug: string
  aliases: string[]
  emailDomains: string[]
  parentId: string | null
  archived?: boolean
  resources: IndexResource[]
  memberIds: string[]
}

export interface RouteSignals {
  /** Ids, slugs, names or aliases the caller gave. */
  explicit?: string[]
  /** Local paths (a Claude Code cwd, a Drive for desktop path). */
  paths?: string[]
  /** Links (Drive folders, repos, sites). */
  urls?: string[]
  /** Drive ids (folders, or the parents of a file). */
  driveIds?: string[]
  /** NOT-05: the projects the series' last reviewed note used. */
  seriesProjectIds?: string[]
  /** Attendee / sender addresses (the user's own are filtered by the caller). */
  emails?: string[]
  /** Known people involved. */
  personIds?: string[]
}

export interface RouteResult {
  projectIds: string[]
  rule: RouteRule
  /** True when nothing was certain: the caller should ask (NOT-06 "To Review"). */
  needsReview: boolean
  /** The projects still in play when no rule decided (best first), max 5. */
  candidates: string[]
  /** One line on why ("attendee domain acme.pt"). */
  reason: string
}

// ─── Matching helpers ──────────────────────────────────────

/** "~/x/" → "/Users/me/x", NFC, no trailing slash. `home` is the user's home when known. */
export function normalisePath(path: string, home?: string | null): string {
  let p = nfc(path.trim())
  if (home && (p === "~" || p.startsWith("~/"))) p = home.replace(/\/+$/, "") + p.slice(1)
  p = p.replace(/\\/g, "/").replace(/\/+/g, "/")
  if (p.length > 1) p = p.replace(/\/+$/, "")
  return p
}

/** True when `child` is `parent` or inside it (both normalised). */
export function isSameOrInside(child: string, parent: string): boolean {
  if (!parent) return false
  return child === parent || child.startsWith(parent.endsWith("/") ? parent : `${parent}/`)
}

/** Comparable form of a link: no scheme, no www, no trailing slash, git forms unified, lower-case host. */
export function normaliseUrl(raw: string): string | null {
  let v = nfc(raw.trim())
  if (!v) return null
  // git@github.com:owner/repo.git → github.com/owner/repo
  const ssh = v.match(/^[\w.-]+@([\w.-]+):(.+)$/)
  if (ssh) v = `https://${ssh[1]}/${ssh[2]}`
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`
  try {
    const u = new URL(v)
    const host = u.hostname.toLowerCase().replace(/^www\./, "")
    const path = u.pathname.replace(/\.git$/, "").replace(/\/+$/, "")
    return `${host}${path}`
  } catch {
    return null
  }
}

/** The domain of an email address, lower case, or null. */
export function emailDomainOf(email: string): string | null {
  const m = nfc(email).trim().toLowerCase().match(/^[^@\s]+@([a-z0-9.-]+\.[a-z]{2,})$/)
  return m ? m[1] : null
}

/** True when `domain` is `projectDomain` or one of its sub-domains (mail.acme.pt ⊂ acme.pt). */
export function domainMatches(domain: string, projectDomain: string): boolean {
  return domain === projectDomain || domain.endsWith(`.${projectDomain}`)
}

/** Webmail domains never identify an organisation. */
export const PUBLIC_EMAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "outlook.com", "live.com", "icloud.com", "me.com", "yahoo.com",
  "proton.me", "protonmail.com", "sapo.pt", "aol.com", "gmx.com", "msn.com",
])

/** Projects an explicit reference names: id, slug, then exact name/alias ("Group › Name" too). */
export function matchExplicit(ref: string, index: IndexProject[]): IndexProject[] {
  const raw = nfc(ref).trim()
  if (!raw) return []
  const byId = index.filter((p) => p.id === raw)
  if (byId.length) return byId
  const bySlug = index.filter((p) => p.slug === raw.toLowerCase())
  if (bySlug.length) return bySlug
  const sep = raw.match(/^(.+?)\s*[>›]\s*(.+)$/)
  const key = nameKey(sep ? sep[2] : raw)
  const parentKey = sep ? nameKey(sep[1]) : null
  const byName = new Map(index.map((p) => [p.id, p]))
  return index.filter((p) => {
    if (![p.name, ...p.aliases].some((n) => nameKey(n) === key)) return false
    if (!parentKey) return true
    const parent = p.parentId ? byName.get(p.parentId) : null
    return !!parent && nameKey(parent.name) === parentKey
  })
}

export interface FolderMatch {
  project: IndexProject
  /** How long the matched path/link was: the deepest folder wins. */
  depth: number
  how: "local_path" | "url" | "drive_id" | "folder_name"
  detail: string
}

/**
 * Projects a path, link or Drive id points at, deepest first:
 *   - a LOCAL_FOLDER resource equal to the path or one of its ancestors;
 *   - a resource link equal to the link (or its parent page);
 *   - a Drive folder resource with that id;
 *   - for a path inside Google Drive for desktop (".../My Drive/A/B"), the
 *     deepest folder whose name is exactly a project's Drive folder label
 *     (names only: a hint, not an identity — the hook says so).
 */
export function matchFolders(signals: Pick<RouteSignals, "paths" | "urls" | "driveIds">, index: IndexProject[], home?: string | null): FolderMatch[] {
  const out: FolderMatch[] = []
  const add = (m: FolderMatch) => {
    const prev = out.find((o) => o.project.id === m.project.id)
    if (!prev) out.push(m)
    else if (m.depth > prev.depth) Object.assign(prev, m)
  }
  for (const rawPath of signals.paths ?? []) {
    const path = normalisePath(rawPath, home)
    for (const p of index) {
      for (const r of p.resources) {
        if (r.type !== "LOCAL_FOLDER" || !r.value) continue
        const rp = normalisePath(r.value, home)
        if (isSameOrInside(path, rp)) add({ project: p, depth: rp.length, how: "local_path", detail: rp })
      }
    }
    // Inside Google Drive for desktop: match folder names, deepest first.
    const drive = path.match(/\/(?:My Drive|Meu Drive|Mi unidad|Mon Drive|Shared drives|Drives partilhados|Shared with me)\/(.+)$/)
    if (drive && !out.some((o) => o.how === "local_path")) {
      const segments = drive[1].split("/")
      for (let i = segments.length - 1; i >= 0; i--) {
        const key = nameKey(segments[i])
        const hits = index.filter((p) => p.resources.some((r) => r.type === "DRIVE_FOLDER" && r.label && nameKey(r.label) === key))
        if (hits.length) {
          for (const h of hits) add({ project: h, depth: segments.slice(0, i + 1).join("/").length, how: "folder_name", detail: segments.slice(0, i + 1).join("/") })
          break
        }
      }
    }
  }
  for (const rawUrl of signals.urls ?? []) {
    const folderId = driveFolderId(rawUrl)
    if (folderId) {
      for (const p of index) if (p.resources.some((r) => r.externalId === folderId)) add({ project: p, depth: 1000, how: "drive_id", detail: folderId })
      continue
    }
    const u = normaliseUrl(rawUrl)
    if (!u) continue
    for (const p of index) {
      for (const r of p.resources) {
        if (!r.url) continue
        const ru = normaliseUrl(r.url)
        if (ru && (u === ru || u.startsWith(`${ru}/`))) add({ project: p, depth: ru.length, how: "url", detail: r.url })
      }
    }
  }
  for (const id of signals.driveIds ?? []) {
    for (const p of index) if (p.resources.some((r) => r.type === "DRIVE_FOLDER" && r.externalId === id)) add({ project: p, depth: 1000, how: "drive_id", detail: id })
  }
  return out.sort((a, b) => b.depth - a.depth)
}

// ─── The router ────────────────────────────────────────────

const MAX_CANDIDATES = 5

/**
 * Routes one new item. `index` holds the workspace's active projects (archived
 * ones are ignored). Only the first deciding rule counts; a rule with several
 * hits narrows the pool for the next ones.
 */
export function routeProject(signals: RouteSignals, index: IndexProject[], opts: { home?: string | null } = {}): RouteResult {
  const active = index.filter((p) => !p.archived)
  let pool: IndexProject[] = active
  const narrowed: string[] = []

  const decide = (rule: RouteRule, hits: IndexProject[], reason: string): RouteResult | null => {
    const inPool = hits.filter((h) => pool.some((p) => p.id === h.id))
    if (inPool.length === 1) {
      return { projectIds: [inPool[0].id], rule, needsReview: false, candidates: [inPool[0].id], reason }
    }
    if (inPool.length > 1) {
      pool = inPool
      narrowed.push(rule)
    }
    return null
  }

  // 1. explicit — every named project is kept (a note may belong to two).
  const explicit = (signals.explicit ?? []).flatMap((ref) => {
    const hits = matchExplicit(ref, active)
    return hits.length === 1 ? hits : []
  })
  if (explicit.length > 0) {
    const ids = [...new Set(explicit.map((p) => p.id))]
    return { projectIds: ids, rule: "explicit", needsReview: false, candidates: ids, reason: "named by the caller" }
  }

  // 2. folder / resource — the deepest match only.
  const folders = matchFolders(signals, active, opts.home)
  if (folders.length > 0) {
    const deepest = folders.filter((f) => f.depth === folders[0].depth)
    const how = deepest[0].how
    // A folder name alone is a hint: it decides, but the item is worth a look.
    const r = decide("folder", deepest.map((f) => f.project), `${how.replace("_", " ")} ${deepest[0].detail}`)
    if (r) return how === "folder_name" ? { ...r, needsReview: true } : r
  }

  // 3. series (NOT-05).
  const series = (signals.seriesProjectIds ?? []).map((id) => active.find((p) => p.id === id)).filter((p): p is IndexProject => !!p)
  if (series.length > 0) {
    const inPool = series.filter((s) => pool.some((p) => p.id === s.id))
    // The series decided before for all of its projects: keep them all.
    if (inPool.length > 0) {
      const ids = inPool.map((p) => p.id)
      return { projectIds: ids, rule: "series", needsReview: false, candidates: ids, reason: "same as the series' last reviewed note" }
    }
  }

  // 4. email domain.
  const domains = [...new Set((signals.emails ?? []).map(emailDomainOf).filter((d): d is string => !!d && !PUBLIC_EMAIL_DOMAINS.has(d)))]
  if (domains.length > 0) {
    const hits = active.filter((p) => p.emailDomains.some((pd) => domains.some((d) => domainMatches(d, pd))))
    const matched = domains.find((d) => hits.some((p) => p.emailDomains.some((pd) => domainMatches(d, pd))))
    const r = decide("email_domain", hits, `attendee domain ${matched ?? domains[0]}`)
    if (r) return r
  }

  // 5. people — the project most of the people belong to, only when it is the only one.
  const people = new Set(signals.personIds ?? [])
  if (people.size > 0) {
    const counts = pool
      .map((p) => ({ p, n: p.memberIds.filter((id) => people.has(id)).length }))
      .filter((c) => c.n > 0)
      .sort((a, b) => b.n - a.n)
    // Sub-projects of one group with the same people: the group's children
    // are separate projects, so only a single best one decides.
    if (counts.length > 0) {
      const top = counts.filter((c) => c.n === counts[0].n)
      const r = decide("people", top.map((c) => c.p), `${counts[0].n} of the people are members`)
      if (r) return r
      if (counts.length > top.length) pool = top.map((c) => c.p)
    }
  }

  // 6. review.
  const candidates = narrowed.length > 0 ? pool.slice(0, MAX_CANDIDATES).map((p) => p.id) : []
  return {
    projectIds: [],
    rule: "review",
    needsReview: true,
    candidates,
    reason: narrowed.length > 0 ? `several projects match (${narrowed.join(", ")})` : "no rule matched",
  }
}
