import { NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { listHomeMeetings } from "@/server/services/meetings"

/**
 * GET /api/calendar/home — Today's meetings card (HOME-01): the last 3
 * meetings that ended and the next ones until the end of the week (at most
 * 5), never the hidden ones, each with its agenda / minutes state.
 * `error: "scope_missing"` asks to connect Calendar.
 */
export async function GET() {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace", recent: [], upcoming: [] }, { status: 400 })
  try {
    const result = await listHomeMeetings(workspaceId, session.user.id)
    const status = !result.error || result.error === "scope_missing" || result.error === "no_account" ? 200 : 502
    return NextResponse.json(result, { status })
  } catch (err) {
    console.error("GET /api/calendar/home failed:", err)
    return NextResponse.json({ error: "api_error", recent: [], upcoming: [] }, { status: 502 })
  }
}
