/**
 * Project router service (UNI-04 / UNI-05): loads the workspace's project
 * index and runs the one rule set in src/lib/project-router.ts. Used by the
 * meeting import, the calendar candidates, quick capture, the MCP write tools
 * (when no project is given), resolve_project and the Claude Code hook.
 */

import { prisma } from "@/lib/prisma"
import { emailDomainOf, routeProject, type IndexProject, type RouteResult, type RouteSignals } from "@/lib/project-router"
import { nameKey, nfc } from "@/lib/project-slug"

export type { RouteResult, RouteSignals } from "@/lib/project-router"

/** The active projects with what the rules need (resources, members, domains). */
export async function loadProjectIndex(workspaceId: string): Promise<IndexProject[]> {
  const rows = await prisma.project.findMany({
    where: { workspaceId, archivedAt: null },
    select: {
      id: true, name: true, slug: true, aliases: true, emailDomains: true, parentId: true,
      resources: { where: { archivedAt: null }, select: { type: true, url: true, value: true, externalId: true, label: true } },
      people: { select: { personId: true } },
    },
  })
  return rows.map((p) => ({
    id: p.id,
    name: p.name,
    slug: p.slug,
    aliases: p.aliases ?? [],
    emailDomains: p.emailDomains ?? [],
    parentId: p.parentId,
    resources: p.resources,
    memberIds: p.people.map((m) => m.personId),
  }))
}

/** Routes one new item with the workspace's projects. Pass `index` when routing many items at once. */
export async function routeForWorkspace(workspaceId: string, signals: RouteSignals, opts: { index?: IndexProject[]; home?: string | null } = {}): Promise<RouteResult> {
  const index = opts.index ?? (await loadProjectIndex(workspaceId))
  return routeProject(signals, index, { home: opts.home })
}

/** People known by these (lower-case) addresses, primary or secondary. */
export async function personIdsByEmail(workspaceId: string, emails: string[]): Promise<string[]> {
  if (!emails.length) return []
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM "Person" p
    WHERE p."workspaceId" = ${workspaceId} AND p."archivedAt" IS NULL
      AND (lower(trim(p.email)) = ANY(${emails}::text[])
           OR (jsonb_typeof(p.emails) = 'array' AND EXISTS (
                 SELECT 1 FROM jsonb_array_elements(p.emails) e
                 WHERE lower(trim(e->>'value')) = ANY(${emails}::text[]))))`
  return rows.map((r) => r.id)
}

/** People known by these addresses (any case; primary or secondary emails). */
export async function personIdsForEmails(workspaceId: string, emails: string[]): Promise<string[]> {
  const wanted = [...new Set(emails.map((e) => nfc(e).trim().toLowerCase()).filter((e) => e.includes("@")))]
  return wanted.length ? personIdsByEmail(workspaceId, wanted) : []
}

export interface ResolvedProject {
  project: { id: string; slug: string; name: string; label: string } | null
  rule: RouteResult["rule"]
  reason: string
  /** Hint-only matches (a Drive folder name) are worth confirming. */
  confirm: boolean
  candidates: { id: string; slug: string; name: string; label: string }[]
  /** For an unlinked folder: the project it most likely is, by name. */
  suggestion: { id: string; slug: string; name: string; label: string } | null
}

/**
 * resolve_project(path | email | url) and the hook's lookup. A `slug` (or id)
 * read from `.kogno.json` is explicit and wins.
 */
export async function resolveProject(
  workspaceId: string,
  input: { path?: string | null; email?: string | null; url?: string | null; slug?: string | null; home?: string | null },
): Promise<ResolvedProject> {
  const index = await loadProjectIndex(workspaceId)
  const byId = new Map(index.map((p) => [p.id, p]))
  const view = (id: string) => {
    const p = byId.get(id)!
    const parent = p.parentId ? byId.get(p.parentId) : null
    return { id: p.id, slug: p.slug, name: p.name, label: parent ? `${parent.name} › ${p.name}` : p.name }
  }
  const emails = input.email ? [input.email] : []
  const personIds = emails.length ? await personIdsForEmails(workspaceId, emails) : []
  const r = routeProject(
    {
      explicit: input.slug ? [input.slug] : [],
      paths: input.path ? [input.path] : [],
      urls: input.url ? [input.url] : [],
      emails,
      personIds,
    },
    index,
    { home: input.home },
  )
  const project = r.projectIds.length === 1 ? view(r.projectIds[0]) : null
  let suggestion: ResolvedProject["suggestion"] = null
  if (!project && input.path) {
    // "This folder isn't linked to a Kogno project. Link it to X?": the
    // deepest path segment that is a project's name or alias.
    const segments = nfc(input.path).split(/[\\/]+/).filter(Boolean).reverse().slice(0, 4)
    for (const seg of segments) {
      const key = nameKey(seg)
      const hits = index.filter((p) => [p.name, ...p.aliases].some((n) => nameKey(n) === key))
      if (hits.length === 1) { suggestion = view(hits[0].id); break }
    }
  }
  return {
    project,
    rule: r.rule,
    reason: r.reason,
    confirm: r.needsReview && !!project,
    candidates: (project ? [] : r.candidates).map(view),
    suggestion,
  }
}

/** Email domain helper for callers that filter the user's own address. */
export function isOwnAddress(email: string, ownEmail: string | null | undefined): boolean {
  return !!ownEmail && nfc(email).trim().toLowerCase() === nfc(ownEmail).trim().toLowerCase()
}

export { emailDomainOf }
