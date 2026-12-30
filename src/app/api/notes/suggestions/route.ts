import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { noteSuggestions } from "@/server/services/note-suggestions"

/** GET /api/notes/suggestions?projectId=… — what the new note dialog offers (NOT-13/15/16). */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return NextResponse.json(await noteSuggestions(workspaceId, req.nextUrl.searchParams.get("projectId")))
}
