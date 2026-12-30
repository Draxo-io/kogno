import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { suggestFolder } from "@/server/services/project-create"

/**
 * GET /api/projects/folder-suggestion?name=…&parentId=… (UNI-09)
 * What "Create new folder" would do: the folder's name and where it goes
 * (the group's Drive folder, or My Drive), and whether a parent must be picked.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const name = req.nextUrl.searchParams.get("name") ?? ""
  const parentId = req.nextUrl.searchParams.get("parentId") || null
  return withServiceErrors(async () => NextResponse.json(await suggestFolder(workspaceId, name, parentId)))
}
