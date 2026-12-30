import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { removeProjectMember, setProjectMemberRole } from "@/server/services/projects"

type Ctx = { params: Promise<{ id: string; personId: string }> }

/** PATCH { role } — the member's role in the project (UNI-03); null clears it. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id, personId } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    return NextResponse.json(await setProjectMemberRole(workspaceId, id, personId, (b.role as string | null) ?? null))
  })
}

/** DELETE — ✕ on a member (PRJ-01): the person leaves the project; nothing else changes. */
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id, personId } = await params
  return withServiceErrors(async () => NextResponse.json(await removeProjectMember(workspaceId, id, personId)))
}
