import { NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { rateLimit } from "@/server/rate-limit"
import { EMBED_BATCH_MAX, embedPendingNotes } from "@/server/services/embeddings"

// Manual backfill for the current workspace: same job as the 5-minute cron
// (GET /api/cron/embed-notes), so restricted notes (UNI-06) are skipped too.
// POST /api/notes/embed-all
// Returns { selected, embedded, restricted, failed } or { skipped: "no_key" }
export async function POST() {
  const workspaceId = await getWorkspaceId()
  const limited = await rateLimit(workspaceId, "embedAll")
  if (limited) return limited
  return NextResponse.json(await embedPendingNotes(EMBED_BATCH_MAX, { workspaceId }))
}
