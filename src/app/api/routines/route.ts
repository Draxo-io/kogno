import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { createRoutine } from "@/server/services/routines"

export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const archived = req.nextUrl.searchParams.get("archived")

  const routines = await prisma.routine.findMany({
    where: {
      workspaceId,
      ...(archived === "true" ? { archivedAt: { not: null } } : archived === "all" ? {} : { archivedAt: null }),
    },
    include: {
      _count: { select: { tasks: true } },
      // ROT-01: the chip and the band need the group ("Acme › Geral").
      projects: { include: { project: { select: { id: true, name: true, parent: { select: { id: true, name: true } } } } } },
    },
    orderBy: { createdAt: "desc" },
  })

  return NextResponse.json(routines)
}

// Accepts the new projectIds array and the old single projectId.
function normalizeProjectIds(projectIds: unknown, projectId: unknown): string[] {
  if (Array.isArray(projectIds)) return [...new Set(projectIds.filter((id): id is string => typeof id === "string" && !!id))]
  return typeof projectId === "string" && projectId ? [projectId] : []
}

export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const b = await req.json()
  return withServiceErrors(async () => {
    const routine = await createRoutine(workspaceId, {
      title: b.title,
      description: b.description,
      priority: b.priority,
      startDate: b.startDate,
      endDate: b.endDate,
      repeatType: b.repeatType,
      repeatInterval: b.repeatInterval,
      repeatDays: b.repeatDays,
      repeatMonthBy: b.repeatMonthBy,
      repeatFrom: b.repeatFrom,
      important: b.important,
      projectIds: normalizeProjectIds(b.projectIds, b.projectId),
    })
    return NextResponse.json(routine, { status: 201 })
  })
}
