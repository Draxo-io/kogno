import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { addProjectResource, listProjectResources } from "@/server/services/project-resources"

/** GET /api/projects/[id]/resources — the project's folders and links (PRJ-02 / UNI-02). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await listProjectResources(workspaceId, id)))
}

/**
 * POST { type?, url?, value?, label?, externalId?, pickedWithPicker? } — adds a
 * folder or link (type guessed from the link). `pickedWithPicker`: the Drive
 * folder came from the Google Picker, so Kogno may write in it (UNI-09).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    const s = (v: unknown) => (typeof v === "string" ? v : null)
    const row = await addProjectResource(workspaceId, id, { type: s(b.type), url: s(b.url), value: s(b.value), label: s(b.label), externalId: s(b.externalId), appAccess: b.pickedWithPicker === true })
    return NextResponse.json(row, { status: 201 })
  })
}
