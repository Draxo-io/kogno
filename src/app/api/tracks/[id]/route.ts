import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getTrack, updateTrack } from "@/server/services/tracks"

/** GET /api/tracks/<id> (TRK-01) — the track, its progress and every step. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await getTrack(workspaceId, id)))
}

/**
 * PATCH /api/tracks/<id> — the quick changes the app allows from a task:
 * { status: "ACTIVE" | "PAUSED" } and { weekdays: ["mon", …] }. Steps are
 * still added, removed and reordered through the MCP.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const status = b.status === "ACTIVE" || b.status === "PAUSED" ? b.status : undefined
  return withServiceErrors(async () => NextResponse.json(await updateTrack(workspaceId, id, {
    ...(status && { status }),
    ...(Array.isArray(b.weekdays) && { weekdays: b.weekdays }),
    ...(typeof b.today === "string" && { today: b.today }),
  })))
}
