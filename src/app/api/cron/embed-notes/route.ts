import { NextResponse } from "next/server"
import { checkInternalToken } from "@/server/internal-auth"
import { EMBED_BATCH_MAX, embedPendingNotes } from "@/server/services/embeddings"

/**
 * Cron (every 5 min, AIX-02): embed up to 100 notes whose embedding is missing
 * or stale. Restricted notes (UNI-06) are marked, never sent to OpenAI.
 * Without OPENAI_API_KEY it does nothing and returns { skipped: "no_key" }.
 */
export async function GET(req: Request) {
  // Fail closed, same as the other crons.
  if (!checkInternalToken(req.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const started = Date.now()
  const result = await embedPendingNotes(EMBED_BATCH_MAX)
  return NextResponse.json({ ...result, elapsed_ms: Date.now() - started })
}
