import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getAgendaRecap } from "@/server/services/agenda-recap"

/** GET /api/notes/<id>/agenda-recap (NOT-30) — { recap } about the previous meeting, or null. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json({ recap: await getAgendaRecap(workspaceId, id) }))
}
