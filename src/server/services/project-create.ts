/**
 * UNI-09: projects are born unified. Creating a project asks "Where do the
 * files live?":
 *   - new       a new Drive folder named after the project, inside the
 *               group's Drive folder (picked once in the Google Picker when
 *               Kogno may not write there yet), or in My Drive for a
 *               top-level project — the default;
 *   - existing  a folder picked in the Google Picker (or, from the MCP, a
 *               folder link);
 *   - none      explicitly no folder (loose tasks).
 * On create Kogno stores the slug, links the folder as a resource (UNI-02)
 * and writes `.kogno.json` into the folder — only into a folder it created
 * or the user picked in this flow (drive.file).
 */

import { kognoFileContent } from "@/lib/kogno-file"
import { driveFolderId } from "@/lib/project-resources"
import { prisma } from "@/lib/prisma"
import { nfc, safeFolderName } from "@/lib/project-slug"
import { createDriveFolder, DriveFolderError, writeKognoFile } from "./drive-folders"
import { invalid, ServiceError } from "./errors"
import { addProjectResource } from "./project-resources"
import { createProject, type ProjectInput } from "./projects"

export type FolderChoice =
  | { mode: "new"; parentFolderId?: string | null }
  | { mode: "existing"; folderId: string; url?: string | null; name?: string | null; picked: boolean }
  | { mode: "none" }

/** The request's `folder` field → a choice. Missing → null (the caller decides whether that is allowed). */
/**
 * `trustPicked`: the caller is the app's own Picker flow (POST /api/projects
 * from the dialog), so `picked: true` is honoured. The MCP never claims it.
 */
export function parseFolderChoice(raw: unknown, opts: { trustPicked?: boolean } = {}): FolderChoice | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== "object" || Array.isArray(raw)) throw invalid("folder must be an object: { mode: \"new\" | \"existing\" | \"none\" }")
  const f = raw as Record<string, unknown>
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null)
  switch (f.mode) {
    case "new":
      return { mode: "new", parentFolderId: s(f.parentFolderId) ?? driveFolderId(s(f.parentUrl)) }
    case "existing": {
      const folderId = s(f.folderId) ?? driveFolderId(s(f.url))
      if (!folderId) throw invalid("An existing folder needs a Drive folder id or link")
      // Only the app's own Picker flow may claim the folder was picked (it grants drive.file).
      const picked = opts.trustPicked === true && f.picked === true
      return { mode: "existing", folderId, url: s(f.url), name: s(f.name), picked }
    }
    case "none":
      return { mode: "none" }
    default:
      throw invalid("folder.mode must be new, existing or none")
  }
}

/** The group's Drive folder (its first one), if it has one. */
export async function groupDriveFolder(workspaceId: string, groupId: string) {
  return prisma.projectResource.findFirst({
    where: { workspaceId, projectId: groupId, type: "DRIVE_FOLDER", archivedAt: null, externalId: { not: null } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true, externalId: true, label: true, url: true, appAccess: true },
  })
}

export interface FolderSuggestion {
  mode: "new"
  folderName: string
  /** Where it would go: the group's folder, or My Drive. */
  inside: string
  parentFolderId: string | null
  /** The group has no Drive folder: the user must pick where (UI) — the MCP suggests linking an existing one. */
  needsParent: boolean
}

/** What "Create new folder" would do for this name and group (shown by the dialog and returned by the MCP). */
export async function suggestFolder(workspaceId: string, name: string, parentId: string | null): Promise<FolderSuggestion> {
  const folderName = safeFolderName(name)
  if (!parentId) return { mode: "new", folderName, inside: "My Drive", parentFolderId: null, needsParent: false }
  const group = await prisma.project.findFirst({ where: { id: parentId, workspaceId }, select: { name: true } })
  const folder = await groupDriveFolder(workspaceId, parentId)
  return {
    mode: "new",
    folderName,
    inside: folder ? folder.label ?? `${group?.name ?? "group"}'s folder` : `${group?.name ?? "the group"} (no Drive folder yet)`,
    parentFolderId: folder?.externalId ?? null,
    needsParent: !folder,
  }
}

export interface CreatedProjectFolder {
  mode: FolderChoice["mode"]
  folderId?: string
  url?: string
  name?: string | null
  /** .kogno.json: written by Kogno, skipped (a folder Kogno may not write in), or failed (reason in `warning`). */
  kognoFile?: "written" | "skipped" | "failed"
  warning?: string
}

export async function createProjectWithFolder(
  workspaceId: string,
  input: ProjectInput,
  folder: FolderChoice,
): Promise<{ project: Awaited<ReturnType<typeof createProject>>; folder: CreatedProjectFolder }> {
  const name = nfc(input.name ?? "").trim()
  if (!name) throw invalid("Name is required")

  if (folder.mode === "none") {
    const project = await createProject(workspaceId, input)
    return { project, folder: { mode: "none" } }
  }

  if (folder.mode === "existing") {
    const project = await createProject(workspaceId, input)
    const res = await addProjectResource(workspaceId, project.id, {
      type: "DRIVE_FOLDER",
      url: folder.url ?? `https://drive.google.com/drive/folders/${folder.folderId}`,
      externalId: folder.folderId,
      label: folder.name ?? null,
      appAccess: folder.picked,
      createdVia: input.createdVia,
    })
    if (!folder.picked) {
      return { project, folder: { mode: "existing", folderId: folder.folderId, url: res.url ?? undefined, name: res.label, kognoFile: "skipped", warning: "Kogno writes .kogno.json only into folders picked in the app; add it by hand or pick the folder on the project page." } }
    }
    const written = await tryWriteKogno(workspaceId, folder.folderId, project)
    return { project, folder: { mode: "existing", folderId: folder.folderId, url: res.url ?? undefined, name: res.label, ...written } }
  }

  // "new": find where, create the folder in Drive first (a failure leaves no
  // half-made project), then the project, the link and .kogno.json.
  let parentFolderId = folder.parentFolderId ?? null
  const pickedParent = !!parentFolderId
  if (!parentFolderId && input.parentId) {
    const g = await groupDriveFolder(workspaceId, input.parentId)
    if (!g?.externalId) {
      throw new DriveFolderError("not_accessible", "The group has no Drive folder yet: choose where to create the project's folder.", { reason: "parent_needed" })
    }
    parentFolderId = g.externalId
  }
  const created = await createDriveFolder(workspaceId, safeFolderName(name), parentFolderId)
  const project = await createProject(workspaceId, input)
  await addProjectResource(workspaceId, project.id, { type: "DRIVE_FOLDER", url: created.url, externalId: created.id, label: created.name, appAccess: true, createdVia: input.createdVia })
  // The parent picked in the Picker for a group that had no folder: it is the
  // group's folder from now on (chosen once), and Kogno may write in it.
  if (pickedParent && input.parentId && parentFolderId) {
    const g = await groupDriveFolder(workspaceId, input.parentId)
    if (!g || g.externalId === parentFolderId) {
      await addProjectResource(workspaceId, input.parentId, { type: "DRIVE_FOLDER", url: `https://drive.google.com/drive/folders/${parentFolderId}`, externalId: parentFolderId, appAccess: true })
    }
  }
  const written = await tryWriteKogno(workspaceId, created.id, project)
  return { project, folder: { mode: "new", folderId: created.id, url: created.url, name: created.name, ...written } }
}

async function tryWriteKogno(workspaceId: string, folderId: string, project: { id: string; slug: string }): Promise<Pick<CreatedProjectFolder, "kognoFile" | "warning">> {
  try {
    await writeKognoFile(workspaceId, folderId, kognoFileContent(project))
    return { kognoFile: "written" }
  } catch (err) {
    if (err instanceof ServiceError) return { kognoFile: "failed", warning: `The folder is linked, but .kogno.json was not written: ${err.message}` }
    throw err
  }
}
