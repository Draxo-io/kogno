import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getSettingsOverview } from "@/server/services/settings"

/** GET /api/settings/overview — what the Settings page shows (SET-01). */
export async function GET() {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => NextResponse.json(await getSettingsOverview(workspaceId)))
}
