import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { invalid } from "@/server/services/errors"
import { addProjectMember } from "@/server/services/projects"

/** POST /api/projects/[id]/members { personId, role? } — PRJ-01 "+ Add" / "+ member" (UNI-03 role). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    if (typeof b.personId !== "string" || !b.personId) throw invalid("personId is required")
    const role = b.role === undefined ? undefined : (b.role as string | null)
    return NextResponse.json(await addProjectMember(workspaceId, id, b.personId, role), { status: 201 })
  })
}
