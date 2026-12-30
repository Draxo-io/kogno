import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { prepareMeetingNote } from "@/server/services/meetings"

/**
 * POST /api/calendar/agenda { eventId } — the click on a meeting (NOT-22):
 * returns the note linked to the event, or creates the agenda pre-filled from
 * the event (the minutes, once the meeting started). The event is read from
 * Google here, never trusted from the client. Idempotent per event.
 */
export async function POST(req: NextRequest) {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace" }, { status: 400 })
  return withServiceErrors(async () => {
    const body = await readJson<{ eventId?: unknown }>(req)
    if (typeof body.eventId !== "string" || !body.eventId) return NextResponse.json({ error: "missing_event_id" }, { status: 400 })
    const res = await prepareMeetingNote(workspaceId, session.user.id, body.eventId)
    return NextResponse.json(res, { status: res.created ? 201 : 200 })
  })
}
