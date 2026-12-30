import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { runMeetingPush, vapidConfig } from "@/server/services/push"

/**
 * Cron (every minute): meeting notifications (NOT-12). Fails closed: without
 * CRON_SECRET, or with a wrong one, it does nothing.
 *
 *   * * * * * curl -fsS -H "Authorization: Bearer $CRON_SECRET" $APP_URL/api/cron/meeting-push
 */
export async function GET(req: Request) {
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const report = await runMeetingPush()
  return NextResponse.json({ ...report, pushConfigured: !!vapidConfig() })
}
