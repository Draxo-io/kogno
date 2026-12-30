import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { NO_STORE } from "@/server/context-key"
import { workspaceForContextKey } from "@/server/context-auth"

/**
 * GET /api/context/projects (UNI-08) — Bearer context key.
 * The workspace's projects with their identity and resources, for the local
 * read-only inventory (scripts/reorg/inventory.py). ?archived=1 includes
 * archived projects.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await workspaceForContextKey(req.headers.get("authorization"))
  if (!workspaceId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const withArchived = req.nextUrl.searchParams.get("archived") === "1"
  const rows = await prisma.project.findMany({
    where: { workspaceId, ...(withArchived ? {} : { archivedAt: null }) },
    select: {
      id: true, name: true, slug: true, aliases: true, parentId: true, archivedAt: true, sensitivity: true,
      parent: { select: { name: true } },
      resources: { where: { archivedAt: null }, select: { type: true, label: true, url: true, value: true, externalId: true, appAccess: true } },
      _count: { select: { tasks: true, notes: true, people: true } },
    },
    orderBy: [{ parentId: "asc" }, { name: "asc" }],
  })
  return NextResponse.json({
    projects: rows.map((p) => ({
      id: p.id, name: p.name, slug: p.slug, aliases: p.aliases, parentId: p.parentId, parentName: p.parent?.name ?? null,
      archived: !!p.archivedAt, sensitivity: p.sensitivity, counts: p._count, resources: p.resources,
    })),
  }, { headers: NO_STORE })
}
