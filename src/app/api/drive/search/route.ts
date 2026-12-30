import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { withServiceErrors } from "@/server/http"
import { listDriveFolderFiles, projectAttachmentSuggestions, searchDrive, type DriveFileMeta } from "@/server/services/attachments"
import { projectDriveFolderIds } from "@/server/services/project-resources"

/**
 * GET /api/drive/search?q=…&noteId=…
 * Drive files by name. Without `q`: the documents attached to other notes of
 * the note's projects and the latest files in the projects' Drive folders
 * (PRJ-02), then the user's recent files (NOT-18).
 */
export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const q = req.nextUrl.searchParams.get("q") ?? ""
  const noteId = req.nextUrl.searchParams.get("noteId")
  return withServiceErrors(async () => {
    let fromProject: Awaited<ReturnType<typeof projectAttachmentSuggestions>> = []
    let fromFolders: DriveFileMeta[] = []
    if (!q.trim() && noteId) {
      const links = await prisma.noteProject.findMany({ where: { noteId, note: { workspaceId } }, select: { projectId: true } })
      const projectIds = links.map((l) => l.projectId)
      fromProject = await projectAttachmentSuggestions(workspaceId, projectIds, noteId)
      const folderIds = await projectDriveFolderIds(workspaceId, projectIds)
      // A folder Drive can't list (removed, no access) never hides the rest.
      fromFolders = await listDriveFolderFiles(workspaceId, folderIds).catch(() => [])
    }
    const files = await searchDrive(workspaceId, q)
    const attached = fromProject.map((a) => ({ id: a.driveFileId, name: a.name, mimeType: a.mimeType, webViewLink: a.webViewLink, iconLink: a.iconLink, modifiedTime: a.modifiedTime }))
    const seen = new Set(attached.map((f) => f.id))
    return NextResponse.json({
      fromProject: [...attached, ...fromFolders.filter((f) => !seen.has(f.id))].slice(0, 12),
      files,
    })
  })
}
