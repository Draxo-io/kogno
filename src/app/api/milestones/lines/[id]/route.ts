import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { archiveLine, updateLine } from "@/server/services/milestones"

/** PATCH /api/milestones/lines/<id> — { title?, category?, kind? }; a new category moves its milestones too. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson<{ title?: string; category?: string; kind?: string }>(req)
    return NextResponse.json(await updateLine(workspaceId, id, b))
  })
}

/** DELETE /api/milestones/lines/<id> — archives the line and its milestones. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await archiveLine(workspaceId, id)))
}
