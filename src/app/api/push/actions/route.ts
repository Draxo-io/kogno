import { NextRequest, NextResponse } from "next/server"
import { getSession, getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { recordPushAction } from "@/server/services/push"

/**
 * POST /api/push/actions { action: "clicked" | "remind_end" | "never", eventIds, seriesId?, endpoint, title?, eventEnd? }
 * Called by the service worker (public/sw.js) when a notification or one of
 * its buttons is used.
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const session = await getSession()
  const b = await req.json().catch(() => ({}))
  return withServiceErrors(async () => {
    await recordPushAction(workspaceId, {
      action: String(b.action ?? ""),
      eventIds: Array.isArray(b.eventIds) ? b.eventIds.map(String) : [],
      seriesId: typeof b.seriesId === "string" ? b.seriesId : null,
      endpoint: typeof b.endpoint === "string" ? b.endpoint : null,
      title: typeof b.title === "string" ? b.title : null,
      eventEnd: typeof b.eventEnd === "string" ? b.eventEnd : null,
      userId: session.user.id,
    })
    return NextResponse.json({ ok: true })
  })
}
