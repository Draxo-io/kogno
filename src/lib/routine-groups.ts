/**
 * ROT-01: routines grouped by project, in the same bands as the Kanban — the
 * top-level project of a routine's first project (its group, or itself) —
 * sorted by name, with "No project" last. Pure module.
 */

export interface RoutineProjectRef {
  project: { id: string; name: string; parent?: { id: string; name: string } | null }
}

export interface RoutineGroup<R> {
  /** The band's project id, or null for "No project". */
  id: string | null
  name: string
  routines: R[]
}

export const NO_PROJECT_LABEL = "No project"

export function routineGroupOf(r: { projects: RoutineProjectRef[] }): { id: string; name: string } | null {
  const p = r.projects[0]?.project
  if (!p) return null
  return p.parent ?? { id: p.id, name: p.name }
}

export function groupRoutinesByProject<R extends { projects: RoutineProjectRef[] }>(routines: R[]): RoutineGroup<R>[] {
  const bands = new Map<string, RoutineGroup<R>>()
  const loose: R[] = []
  for (const r of routines) {
    const g = routineGroupOf(r)
    if (!g) { loose.push(r); continue }
    const band = bands.get(g.id) ?? { id: g.id, name: g.name, routines: [] }
    band.routines.push(r)
    bands.set(g.id, band)
  }
  const out = [...bands.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
  if (loose.length) out.push({ id: null, name: NO_PROJECT_LABEL, routines: loose })
  return out
}
