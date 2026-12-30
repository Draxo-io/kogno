import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { PROJECT_NOTES_PAGE, projectNotesPage } from "@/server/services/project-detail"

/** GET /api/projects/[id]/notes?offset=20&limit=20 — the next page of the project's notes (PRJ-04). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const offset = Number(req.nextUrl.searchParams.get("offset")) || 0
  const limit = Number(req.nextUrl.searchParams.get("limit")) || PROJECT_NOTES_PAGE
  return withServiceErrors(async () => NextResponse.json(await projectNotesPage(workspaceId, id, offset, limit)))
}
