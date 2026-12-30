import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { archiveProject, updateProject } from "@/server/services/projects"
import { getProjectDetail } from "@/server/services/project-detail"

/**
 * GET /api/projects/[id] — the project page (PRJ-04): consolidated tasks (open
 * and done in the last 30 days, every done one with ?done=all), the first page
 * of notes (`notesTotal` tells how many there are; GET ./notes for the next),
 * members with roles, people seen in notes, routines and resources.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const allDone = req.nextUrl.searchParams.get("done") === "all"
  return withServiceErrors(async () => NextResponse.json(await getProjectDetail(workspaceId, id, { allDone })))
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- validated by the service
    const b = await readJson<Record<string, any>>(req)
    return NextResponse.json(
      await updateProject(workspaceId, id, {
        name: b.name,
        description: b.description,
        parentId: b.parentId,
        isFavorite: b.isFavorite,
        folderUrl: b.folderUrl,
        status: b.status,
        sensitivity: b.sensitivity,
        emailDomains: Array.isArray(b.emailDomains) ? b.emailDomains.filter((d: unknown): d is string => typeof d === "string") : undefined,
        personIds: Array.isArray(b.personIds) ? b.personIds : undefined,
        focusMinutes: b.focusMinutes,
        focusUnit: b.focusUnit,
        reviewEvery: b.reviewEvery,
        focusMode: b.focusMode,
      }),
    )
  })
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await archiveProject(workspaceId, id)))
}
