import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { activeBlock } from "@/server/services/focus"

/** GET /api/focus/active?today=YYYY-MM-DD — the running (or paused today) block, or null. */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json({ block: await activeBlock(workspaceId, { today: req.nextUrl.searchParams.get("today") }) }))
}
