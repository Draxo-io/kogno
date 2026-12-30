import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { getPersonOverview } from "@/server/services/person-overview"

/** GET /api/people/[id]/overview — what the person page shows first (PPL-02). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await getPersonOverview(workspaceId, id)))
}
