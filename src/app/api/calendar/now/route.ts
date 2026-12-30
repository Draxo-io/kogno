import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { getBarItems } from "@/server/services/calendar-suggestions"

/**
 * GET /api/calendar/now — the "Now on your calendar" bar (NOT-10): events
 * running or ended < 2 h ago without a note, filtered by "Not now", the
 * series rules and the settings. `error: "scope_missing"` asks to connect Calendar.
 */
export async function GET() {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace", items: [] }, { status: 400 })
  try {
    return NextResponse.json(await getBarItems(workspaceId, session.user.id))
  } catch (err) {
    console.error("GET /api/calendar/now failed:", err)
    return NextResponse.json({ error: "api_error", items: [] }, { status: 502 })
  }
}
