import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { addAttachment, listAttachments } from "@/server/services/attachments"

/** GET /api/notes/<id>/attachments — the note's Drive documents (NOT-18). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return NextResponse.json(await listAttachments(workspaceId, id))
}

/** POST /api/notes/<id>/attachments { driveFileId } | { url } — attach a Drive file or a pasted link. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const b = await req.json().catch(() => ({}))
  return withServiceErrors(async () => {
    const files: string[] = Array.isArray(b.driveFileIds) ? b.driveFileIds : []
    if (files.length) {
      const rows = []
      for (const driveFileId of files) rows.push(await addAttachment(workspaceId, id, { driveFileId, source: "manual" }))
      return NextResponse.json(rows, { status: 201 })
    }
    const row = await addAttachment(workspaceId, id, { driveFileId: b.driveFileId, url: b.url })
    return NextResponse.json(row, { status: 201 })
  })
}
