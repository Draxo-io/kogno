import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { removeAttachment } from "@/server/services/attachments"

/** DELETE /api/notes/<id>/attachments/<attachmentId> — the note forgets the file; Drive is untouched. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string; attachmentId: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id, attachmentId } = await params
  return withServiceErrors(async () => NextResponse.json(await removeAttachment(workspaceId, id, attachmentId)))
}
