import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { listFocus } from "@/server/services/focus"

/** GET /api/focus/overview (FOC-03) — { focus: projects with a target, outOfFocus }. */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json(await listFocus(workspaceId, { today: req.nextUrl.searchParams.get("today") })))
}
