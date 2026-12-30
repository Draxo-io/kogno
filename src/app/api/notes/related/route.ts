import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { noteLinks, parseIds, relatedNotes } from "@/server/services/related"

/**
 * GET /api/notes/related?noteId=…[&projectIds=a,b&personIds=c,d]
 * Published notes sharing a project or a person with the note (the note
 * itself left out), newest first, at most 20: [{ id, title, date, isDraft }].
 * Without projectIds / personIds, the note's own links are used.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { searchParams } = req.nextUrl
  const noteId = searchParams.get("noteId")
  let projectIds = parseIds(searchParams.get("projectIds"))
  let personIds = parseIds(searchParams.get("personIds"))

  if (!searchParams.has("projectIds") && !searchParams.has("personIds")) {
    if (!noteId) return NextResponse.json({ error: "noteId or projectIds / personIds required" }, { status: 400 })
    const links = await noteLinks(workspaceId, noteId)
    if (!links) return NextResponse.json({ error: "Not found" }, { status: 404 })
    ;({ projectIds, personIds } = links)
  }

  return NextResponse.json(await relatedNotes(workspaceId, { projectIds, personIds, excludeIds: noteId ? [noteId] : [] }))
}
