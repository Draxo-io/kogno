import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { listTracks } from "@/server/services/tracks"

/** GET /api/tracks?status=DONE (TRK-01) — { tracks }: active and paused by default, without their steps. */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const status = req.nextUrl.searchParams.get("status")
  return withServiceErrors(async () => NextResponse.json({ tracks: await listTracks(workspaceId, { status }) }))
}
