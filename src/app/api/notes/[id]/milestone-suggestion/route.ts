import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { noteMilestoneSuggestion } from "@/server/services/milestone-suggestions"

/**
 * GET /api/notes/<id>/milestone-suggestion — "Save as milestone?" (TML-02):
 * { suggestion: { reason, text, parsed, source } | null }. Never saves.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await noteMilestoneSuggestion(workspaceId, id)))
}
