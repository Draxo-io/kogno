import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { dismissOccurrence, undismissOccurrence } from "@/server/services/calendar-suggestions"

/** POST /api/calendar/dismiss { eventId, title? } — "Not now": hides this occurrence only. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const { eventId, title } = await req.json().catch(() => ({}))
  return withServiceErrors(async () => {
    await dismissOccurrence(workspaceId, String(eventId ?? ""), typeof title === "string" ? title : null)
    return NextResponse.json({ ok: true })
  })
}

/** DELETE /api/calendar/dismiss?eventId=… — Undo of "Not now". */
export async function DELETE(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const eventId = req.nextUrl.searchParams.get("eventId") ?? ""
  return withServiceErrors(async () => {
    await undismissOccurrence(workspaceId, eventId)
    return NextResponse.json({ ok: true })
  })
}
