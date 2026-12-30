import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { removeProjectResource, updateProjectResource } from "@/server/services/project-resources"

type Ctx = { params: Promise<{ id: string; resourceId: string }> }

/** PATCH { label } — renames a folder or link. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id, resourceId } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    return NextResponse.json(await updateProjectResource(workspaceId, id, resourceId, { label: typeof b.label === "string" ? b.label : null }))
  })
}

/** DELETE — ✕: Kogno forgets the folder or link (soft delete); nothing changes in Drive. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id, resourceId } = await params
  return withServiceErrors(async () => NextResponse.json(await removeProjectResource(workspaceId, id, resourceId)))
}
