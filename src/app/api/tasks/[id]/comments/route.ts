import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { addComment } from "@/server/services/task-comments"

/** POST /api/tasks/<id>/comments { text } → the task, with its comments (TSK-20). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const body = await req.json().catch(() => ({}))
  return withServiceErrors(async () => NextResponse.json(await addComment(workspaceId, id, body?.text)))
}
