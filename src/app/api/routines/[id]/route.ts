import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { archiveRoutine, updateRoutine } from "@/server/services/routines"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params

  const routine = await prisma.routine.findFirst({
    where: { id, workspaceId },
    include: {
      tasks: {
        where: { archivedAt: null },
        orderBy: { dueDate: "asc" },
      },
      projects: { include: { project: { select: { id: true, name: true } } } },
    },
  })

  if (!routine) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json(routine)
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const b = await req.json()
  // projectIds (array) or the old single projectId ("" / null clears)
  const projectIds: string[] | undefined = Array.isArray(b.projectIds)
    ? [...new Set((b.projectIds as unknown[]).filter((v): v is string => typeof v === "string" && !!v))]
    : b.projectId !== undefined
      ? (b.projectId ? [b.projectId as string] : [])
      : undefined
  return withServiceErrors(async () =>
    NextResponse.json(
      await updateRoutine(workspaceId, id, {
        title: b.title,
        description: b.description,
        priority: b.priority,
        status: b.status,
        startDate: b.startDate,
        endDate: b.endDate,
        repeatType: b.repeatType,
        repeatInterval: b.repeatInterval,
        repeatDays: b.repeatDays,
        repeatMonthBy: b.repeatMonthBy,
        repeatFrom: b.repeatFrom,
        important: b.important,
        projectIds,
      }),
    ),
  )
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const archiveTasks = req.nextUrl.searchParams.get("archiveTasks") === "true"
  return withServiceErrors(async () => NextResponse.json(await archiveRoutine(workspaceId, id, { archiveTasks })))
}
