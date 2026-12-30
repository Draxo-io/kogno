import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { AVATAR_BATCH_MAX, resolvePendingAvatars } from "@/server/services/avatars"

/**
 * Cron (e.g. every 30 min, PPL-01): looks up a photo for up to 40 people who
 * have none — a real Gravatar, unavatar from their social handles, or their
 * company's logo. Google and hand-set photos are never replaced.
 * UNAVATAR_URL points at a self-hosted unavatar (default https://unavatar.io).
 */
export async function GET(req: Request) {
  // Fail closed, same as the other crons.
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const started = Date.now()
  const result = await resolvePendingAvatars({ limit: AVATAR_BATCH_MAX })
  return NextResponse.json({ ...result, elapsed_ms: Date.now() - started })
}
