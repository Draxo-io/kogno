import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { listUpcomingMeetings } from "@/server/services/meetings"

/**
 * GET /api/calendar/upcoming — Notes → Meetings (NOT-22): the meetings of
 * today, tomorrow and the rest of the week, each with its agenda / minutes
 * state. `error: "scope_missing"` asks to connect Calendar. Hidden meetings
 * (series set to "Never", occurrences hidden) are left out and counted in
 * `hiddenCount`; `?includeHidden=1` returns them too, flagged
 * `hidden: "occurrence" | "series"`.
 */
export async function GET(req: NextRequest) {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace", days: [], hiddenCount: 0 }, { status: 400 })
  try {
    const includeHidden = ["1", "true"].includes(req.nextUrl.searchParams.get("includeHidden") ?? "")
    const result = await listUpcomingMeetings(workspaceId, session.user.id, new Date(), { includeHidden })
    // scope_missing / no_account are expected until the user connects Calendar — not a fault.
    const status = !result.error || result.error === "scope_missing" || result.error === "no_account" ? 200 : 502
    return NextResponse.json(result, { status })
  } catch (err) {
    console.error("GET /api/calendar/upcoming failed:", err)
    return NextResponse.json({ error: "api_error", days: [], hiddenCount: 0 }, { status: 502 })
  }
}
