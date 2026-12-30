import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { rateLimit } from "@/server/rate-limit"
import { runMeetImport } from "@/server/services/integration-status"

/** POST /api/meetings/sync — import Google Meet notes now, for the signed-in user. */
export async function POST() {
  const workspaceId = await getWorkspaceId()
  const limited = await rateLimit(workspaceId, "meetingsSync")
  if (limited) return limited
  try {
    const r = await runMeetImport(workspaceId)
    return NextResponse.json({
      scanned: r.scanned, created: r.created, attached: r.attached,
      updated: r.updated, failed: r.failed, partial: r.partial,
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}
