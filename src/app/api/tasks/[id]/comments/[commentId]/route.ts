import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { deleteComment, editComment } from "@/server/services/task-comments"

type Ctx = { params: Promise<{ id: string; commentId: string }> }

/** PATCH /api/tasks/<id>/comments/<commentId> { text } → the task (TSK-20). */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id, commentId } = await params
  const body = await req.json().catch(() => ({}))
  return withServiceErrors(async () => NextResponse.json(await editComment(workspaceId, id, commentId, body?.text)))
}

/** DELETE /api/tasks/<id>/comments/<commentId> → the task; the comment is archived. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id, commentId } = await params
  return withServiceErrors(async () => NextResponse.json(await deleteComment(workspaceId, id, commentId)))
}
