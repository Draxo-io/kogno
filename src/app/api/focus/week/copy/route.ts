import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { copyPreviousWeek } from "@/server/services/focus"

/** POST /api/focus/week/copy { week } (FOC-04) — last week's quotas into this week; planned days stay. */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = await req.json().catch(() => ({}))
  return withServiceErrors(async () => NextResponse.json(await copyPreviousWeek(workspaceId, { week: typeof body?.week === "string" ? body.week : null })))
}
