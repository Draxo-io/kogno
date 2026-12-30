import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getAgendaSuggestions } from "@/server/services/meetings"

/**
 * GET /api/notes/<id>/agenda-suggestions — for an agenda of a recurring
 * series (NOT-22): the previous meeting's points still open and the open
 * tasks with the agenda's people, to add with one tap.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await getAgendaSuggestions(workspaceId, id)))
}
