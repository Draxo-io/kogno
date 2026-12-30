import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { saveCalendarNote, type CalendarNoteInput } from "@/server/services/calendar-notes"

/**
 * POST /api/calendar/notes
 * Creates the note for a calendar event, pre-filled from it (title, date,
 * time, platform and link, people, project) and linked by its event id, so
 * the Meet import joins it without review (NOT-04).
 *
 * `text` (NOT-10 quick note from the bar or the push screen): the note body
 * is just that text. Without it, the body starts with the attendee list
 * (full minutes). Idempotent per event: when a note already exists, a quick
 * note's text is appended to it and its id returned. The rules live in
 * saveCalendarNote (src/server/services/calendar-notes.ts), shared with the
 * MCP's add_meeting_note.
 */
export async function POST(req: NextRequest) {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace" }, { status: 400 })

  return withServiceErrors(async () => {
    const body = await readJson<CalendarNoteInput>(req)
    if (!body.eventId) return NextResponse.json({ error: "missing_event_id" }, { status: 400 })
    const res = await saveCalendarNote(workspaceId, body)
    return NextResponse.json({ id: res.id, alreadyExisted: res.alreadyExisted }, { status: res.alreadyExisted ? 200 : 201 })
  })
}
