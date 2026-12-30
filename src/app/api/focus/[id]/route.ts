import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { actOnBlock, deleteBlock, getBlock } from "@/server/services/focus"

type Ctx = { params: Promise<{ id: string }> }

/** GET /api/focus/<id> (FOC-01) — one block. */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await getBlock(workspaceId, id)))
}

/** PATCH /api/focus/<id> — { action: start | pause | end | work_on (taskId) | notes (notes) | plan (minutes, startTime) }. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  return withServiceErrors(async () => NextResponse.json(await actOnBlock(workspaceId, id, body)))
}

/** DELETE /api/focus/<id> — only a block with no time on it. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await deleteBlock(workspaceId, id)))
}
