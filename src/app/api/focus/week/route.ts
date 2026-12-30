import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { setQuota, setWorked, weekPlan } from "@/server/services/focus"

/** GET /api/focus/week?week=YYYY-MM-DD&today=… (FOC-04) — the week's plan: days, one row per goal, each day's quota. */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const sp = req.nextUrl.searchParams
  return withServiceErrors(async () => NextResponse.json(await weekPlan(workspaceId, { week: sp.get("week"), today: sp.get("today") })))
}

/**
 * PUT /api/focus/week { projectId, day, minutes } — one day's quota (0 removes it).
 * PUT /api/focus/week { projectId, day, worked } — FOC-05: corrects the minutes worked that day.
 */
export async function PUT(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const body = await req.json().catch(() => ({}))
  return withServiceErrors(async () => NextResponse.json(
    body && body.worked !== undefined
      ? await setWorked(workspaceId, { projectId: body.projectId, day: body.day, minutes: body.worked })
      : await setQuota(workspaceId, body ?? {}),
  ))
}
