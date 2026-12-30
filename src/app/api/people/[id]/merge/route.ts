import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { mergePeople } from "@/server/services/people-merge"

// POST /api/people/[id]/merge
// Body: { loserId: string }
// Keeps [id] (winner), reassigns all relations from loserId (notes, projects,
// tasks, follow-ups they deliver, extracts) and archives loserId, in one
// transaction (src/server/services/people-merge.ts).
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id: winnerId } = await params
  return withServiceErrors(async () => {
    const { loserId } = await readJson<{ loserId?: unknown }>(req)
    const winner = await mergePeople(workspaceId, winnerId, typeof loserId === "string" ? loserId : "")
    return NextResponse.json({ success: true, winner })
  })
}
