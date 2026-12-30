import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { rateLimit } from "@/server/rate-limit"
import { searchNotes } from "@/server/services/search"

/**
 * GET /api/notes/search?q=…&limit=20&source=all
 * Hybrid search (keywords + meaning, Reciprocal Rank Fusion). Returns
 * { query, searchType: "hybrid" | "keyword", count, results: Note[] } with
 * `searchScore`, `similarity` (semantic hits) and `matchedBy` on each note.
 * `?lite=1` returns the list shape (no bodies), as GET /api/notes does.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const limited = await rateLimit(workspaceId, "notesSearch")
  if (limited) return limited
  const { searchParams } = req.nextUrl
  const q = searchParams.get("q") ?? ""
  const limit = Number(searchParams.get("limit") ?? 20)
  return withServiceErrors(async () =>
    NextResponse.json(await searchNotes(workspaceId, q, {
      limit,
      includeAgent: searchParams.get("source") === "all",
      lite: searchParams.get("lite") === "1",
    })),
  )
}
