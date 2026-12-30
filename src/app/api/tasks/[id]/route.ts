import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { archiveTask, taskInclude, updateTask, withCounters, type TaskUpdate } from "@/server/services/tasks"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params

  const task = await prisma.task.findFirst({
    where: { id, workspaceId },
    include: { ...taskInclude, routine: true, note: true },
  })

  if (!task) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json(withCounters(task))
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const body = await readJson<TaskUpdate>(req)
    const { task, deduplicated } = await updateTask(workspaceId, id, body)
    // A routine task rescheduled onto a day that already has one was archived instead
    if (deduplicated) return NextResponse.json({ ...withCounters(task), _deduplicated: true })
    return NextResponse.json(withCounters(task))
  })
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const reason = req.nextUrl.searchParams.get("reason") === "cancelled" ? "cancelled" : null
  return withServiceErrors(async () => NextResponse.json(await archiveTask(workspaceId, id, { reason })))
}
