import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Strips accents/diacritics and lowercases — enables accent-insensitive search */
export function normalizeSearch(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
}

/** "Parent › Child" for a sub-project, the plain name otherwise. */
export function projectPath(p: { name: string; parent?: { name: string } | null }): string {
  return p.parent ? `${p.parent.name} › ${p.name}` : p.name
}

/**
 * Renames sub-projects in a raw /api/projects list to their full path, so
 * pickers and chips show "Financeiro › Investimentos" instead of the bare child.
 */
export function withProjectPaths<T extends { id: string; name: string; parentId?: string | null }>(list: T[]): T[] {
  const byId = new Map(list.map((p) => [p.id, p.name]))
  return list.map((p) => {
    const parent = p.parentId ? byId.get(p.parentId) : undefined
    return parent ? { ...p, name: `${parent} › ${p.name}` } : p
  })
}
