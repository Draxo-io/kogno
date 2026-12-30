import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { archiveMilestone, updateMilestone, type MilestoneUpdate } from "@/server/services/milestones"

/** PATCH /api/milestones/<id> — only the fields sent change. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson<MilestoneUpdate>(req)
    return NextResponse.json(await updateMilestone(workspaceId, id, b))
  })
}

/** DELETE /api/milestones/<id> — soft delete (archivedAt). */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await archiveMilestone(workspaceId, id)))
}
