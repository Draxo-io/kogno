import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { noteLinks, parseIds, relatedTasks } from "@/server/services/related"

/**
 * GET /api/tasks/related?projectIds=a,b&personIds=c,d[&excludeIds=…] or ?noteId=…
 * Open tasks of those projects or concerning those people, at most 20:
 * [{ id, title, status, priority }]. With only noteId, the note's links are
 * used and the note's own tasks are left out.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { searchParams } = req.nextUrl
  const noteId = searchParams.get("noteId")
  let projectIds = parseIds(searchParams.get("projectIds"))
  let personIds = parseIds(searchParams.get("personIds"))
  const excludeIds = parseIds(searchParams.get("excludeIds"), 200)

  if (!searchParams.has("projectIds") && !searchParams.has("personIds")) {
    if (!noteId) return NextResponse.json({ error: "noteId or projectIds / personIds required" }, { status: 400 })
    const links = await noteLinks(workspaceId, noteId)
    if (!links) return NextResponse.json({ error: "Not found" }, { status: 404 })
    ;({ projectIds, personIds } = links)
  }

  return NextResponse.json(await relatedTasks(workspaceId, {
    projectIds,
    personIds,
    excludeIds,
    ...(noteId && { excludeNoteId: noteId }),
  }))
}
