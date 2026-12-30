import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { archiveWithChecklist, getArchiveChecklist } from "@/server/services/project-archive"

/**
 * UNI-07 — archiving with a checklist.
 * GET: open tasks, sub-projects, Drive folders (and whether Kogno may move
 * them to "_Archive"), infra services and links to shut down by hand.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => NextResponse.json(await getArchiveChecklist(workspaceId, id)))
}

/**
 * POST { tasks: "keep" | "complete" | "move", moveToProjectId?, archiveFolderResourceIds?: string[] }
 * Archives the project and does only what was ticked. Nothing is deleted.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    return NextResponse.json(await archiveWithChecklist(workspaceId, id, b))
  })
}
