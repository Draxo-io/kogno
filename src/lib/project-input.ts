/**
 * PRJ-09: typing a project in a picker. "Empr" + Tab completes the group to
 * "Empreendedorismo › ", so only the sub-project is left to type; "Parent ›
 * Child" (or "Parent > Child") finds or creates a sub-project; a name that
 * is already a project's (its full path, or its own name when no parent is
 * typed) is never offered for creation again. Pure, client-safe.
 */

import { normalizeSearch } from "./utils"

type P = { id: string; name: string; hasChildren?: boolean; parentId?: string | null }

const SEP = /\s*[>›]\s*/

/** Lower-cased, accent-free, with ">" read as "›" and spaces around it tidied. */
export function projectQueryKey(q: string): string {
  return normalizeSearch(q.trim()).replace(SEP, " › ")
}

const leaf = (name: string) => name.split(" › ").pop() ?? name

/** A root project (a group first) whose name starts with what was typed, as "Name › ". */
export function completeParent(query: string, projects: P[]): string | null {
  const q = projectQueryKey(query)
  if (!q || q.includes("›")) return null
  const roots = projects.filter((p) => !p.name.includes(" › ") && !p.parentId)
  const hit =
    roots.find((p) => p.hasChildren && normalizeSearch(p.name).startsWith(q)) ??
    projects.find((p) => p.hasChildren && normalizeSearch(p.name).startsWith(q)) ??
    roots.find((p) => normalizeSearch(p.name).startsWith(q))
  return hit ? `${hit.name} › ` : null
}

/** The projects matching the query (full path, so "empr › bul" works). */
export function matchProjects<T extends P>(query: string, projects: T[]): T[] {
  const q = projectQueryKey(query)
  if (!q) return []
  return projects.filter((p) => normalizeSearch(p.name).includes(q))
}

/** True when the query already names a project: its full path, or its own name. */
export function namesExistingProject(query: string, projects: P[]): boolean {
  const q = projectQueryKey(query)
  if (!q) return true
  // "Bulletin" alone is the existing "Empreendedorismo › Bulletin"; with a
  // parent typed, only that exact path counts.
  return projects.some((p) => normalizeSearch(p.name) === q || (!q.includes("›") && normalizeSearch(leaf(p.name)) === q))
}

/** What "Create" sends: a sub-project when the part before "›" is a project. */
export function newProjectBody(raw: string, projects: P[]): { name: string; parentId?: string } {
  const m = raw.trim().match(/^(.+?)\s*[>›]\s*(.+)$/)
  if (!m) return { name: raw.trim() }
  const parentKey = normalizeSearch(m[1].trim())
  const parent =
    projects.find((p) => p.hasChildren && normalizeSearch(p.name) === parentKey) ??
    projects.find((p) => normalizeSearch(p.name) === parentKey)
  return parent ? { name: m[2].trim(), parentId: parent.id } : { name: raw.trim() }
}
