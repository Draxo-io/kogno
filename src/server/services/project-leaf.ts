/**
 * PRJ-10: a parent project only groups. Tasks, notes,
 * routines and tracks live in a sub-project; one given a parent (by Claude,
 * an email, an import) goes to the parent's "Geral" sub-project, created when
 * missing. Focus targets, folders, people and email domains stay on the
 * parent and its sub-projects inherit them.
 */

import { prisma } from "@/lib/prisma"
import { baseSlug, uniqueSlug } from "@/lib/project-slug"

/** The "Geral" sub-project of a parent, made on first need. */
async function geralOf(workspaceId: string, parent: { id: string; slug: string }) {
  const found = await prisma.project.findFirst({
    where: { workspaceId, parentId: parent.id, archivedAt: null, name: { equals: "Geral", mode: "insensitive" } },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  })
  if (found) return found.id
  const base = baseSlug("Geral", parent.slug)
  const taken = await prisma.project.findMany({ where: { workspaceId, slug: { startsWith: base } }, select: { slug: true } })
  const created = await prisma.project.create({
    data: { workspaceId, name: "Geral", slug: uniqueSlug(base, new Set(taken.map((t) => t.slug))), parentId: parent.id, createdVia: "SYSTEM" },
    select: { id: true },
  })
  return created.id
}

/** The same ids, each parent (a project with active sub-projects) replaced by its "Geral". */
export async function leafProjectIds(workspaceId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return ids
  const rows = await prisma.project.findMany({
    where: { workspaceId, id: { in: ids } },
    select: { id: true, slug: true, _count: { select: { children: { where: { archivedAt: null } } } } },
  })
  const parents = rows.filter((p) => (p._count?.children ?? 0) > 0)
  if (!parents.length) return ids
  const swap = new Map<string, string>()
  for (const p of parents) swap.set(p.id, await geralOf(workspaceId, p))
  return [...new Set(ids.map((id) => swap.get(id) ?? id))]
}
