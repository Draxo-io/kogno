import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { rateLimit } from "@/server/rate-limit"
import { resolvePendingAvatars } from "@/server/services/avatars"

/** POST — "Find photos now" (Settings, PPL-01): the next batch of this workspace's people without a photo. */
export async function POST() {
  const workspaceId = await getWorkspaceId()
  const limited = await rateLimit(workspaceId, "avatarsBatch")
  if (limited) return limited
  return withServiceErrors(async () => NextResponse.json(await resolvePendingAvatars({ workspaceId, limit: 24 })))
}
