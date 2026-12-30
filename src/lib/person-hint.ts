// Helpers for telling contacts apart in pickers, where two "Victor Fornos
// Hadid" would otherwise look identical.

type RawPerson = {
  name: string
  email?: string | null
  phone?: string | null
  company?: string | null
  possibleDuplicate?: boolean
  _count?: { notes?: number; tasks?: number; projects?: number }
}

/** How much the user has actually worked with this person. */
export function personLinkCount(p: RawPerson): number {
  return (p._count?.tasks ?? 0) + (p._count?.notes ?? 0) + (p._count?.projects ?? 0)
}

/** Second line under the name: what distinguishes this contact. */
export function personHint(p: RawPerson): string {
  const parts: string[] = []
  if (p.email) parts.push(p.email)
  else if (p.company) parts.push(p.company)
  if (p.phone) {
    const digits = p.phone.replace(/\D/g, "")
    if (digits.length >= 4) parts.push(`…${digits.slice(-4)}`)
  }
  const tasks = p._count?.tasks ?? 0
  const notes = p._count?.notes ?? 0
  if (tasks) parts.push(`${tasks} task${tasks !== 1 ? "s" : ""}`)
  if (notes) parts.push(`${notes} note${notes !== 1 ? "s" : ""}`)
  return parts.join(" · ")
}

/** People you work with first; the 1800 imported-and-never-used contacts last. */
export function rankPeople<T extends RawPerson>(list: T[]): T[] {
  return [...list].sort((a, b) => personLinkCount(b) - personLinkCount(a) || a.name.localeCompare(b.name))
}
