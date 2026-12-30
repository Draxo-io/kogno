import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { refreshDriveFolderNames } from "@/server/services/project-resources"

/** POST — Drive folders still shown as a bare link get their real folder name (PRJ-02). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json({ updated: await refreshDriveFolderNames(workspaceId, id) }))
}
