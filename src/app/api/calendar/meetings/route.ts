import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { getMeetingsNeedingMinutes } from "@/lib/calendar"
import { getNotificationSettings } from "@/server/services/calendar-suggestions"

/**
 * GET /api/calendar/meetings
 * Meetings running now or ended up to 2 h ago, annotated with matched people,
 * suggested projects (inherited from the series when it has a reviewed note)
 * and whether a note already exists. Used by "Is this the meeting X?" (NOT-04).
 */
export async function GET() {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace" }, { status: 400 })

  const settings = await getNotificationSettings(workspaceId)
  const result = await getMeetingsNeedingMinutes(session.user.id, workspaceId, 2, settings.timeZone)

  if ("error" in result) {
    // scope_missing is expected until the user re-authorises — not a fault.
    const status = result.error === "scope_missing" || result.error === "no_account" ? 200 : 502
    return NextResponse.json({ error: result.error, meetings: [] }, { status })
  }

  return NextResponse.json(result)
}
