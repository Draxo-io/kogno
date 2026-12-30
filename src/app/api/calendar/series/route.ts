import { NextRequest, NextResponse } from "next/server"
import { getSession } from "@/lib/session"
import { isSeriesLevel } from "@/lib/notification-rules"
import { withServiceErrors } from "@/server/http"
import { keepNotifying, listSeriesRules, setSeriesLevel } from "@/server/services/calendar-suggestions"

/** GET /api/calendar/series — the series with a rule of their own (NOT-14). */
export async function GET() {
  const session = await getSession()
  const workspaceId = session.user.workspaceId!
  return NextResponse.json({ rules: await listSeriesRules(workspaceId) })
}

/**
 * POST /api/calendar/series { seriesId, title?, level: "ALL" | "BAR_ONLY" | "NEVER" | null }
 * Sets the rule of a recurring series for the bar and notifications; `null`
 * ("Suggest again") removes it. { seriesId, action: "keep" } answers "Stop
 * notifying?" with "Keep notifying".
 */
export async function POST(req: NextRequest) {
  const session = await getSession()
  const workspaceId = session.user.workspaceId!
  const b = await req.json().catch(() => ({}))
  return withServiceErrors(async () => {
    if (b.action === "keep") {
      await keepNotifying(workspaceId, String(b.seriesId ?? ""))
      return NextResponse.json({ ok: true })
    }
    if (b.level !== null && !isSeriesLevel(b.level)) {
      return NextResponse.json({ error: "level must be ALL, BAR_ONLY, NEVER or null" }, { status: 400 })
    }
    const rule = await setSeriesLevel(workspaceId, {
      seriesId: String(b.seriesId ?? ""),
      title: typeof b.title === "string" ? b.title : null,
      level: b.level,
      userId: session.user.id,
    })
    return NextResponse.json(rule)
  })
}
