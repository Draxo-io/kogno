/**
 * archive-checklist.ts
 * UNI-07: archiving a project suggests closing what hangs off it, so nothing
 * keeps pointing at dead things (the same rule as for DNS):
 *   - open tasks: keep, mark done, or move to another project;
 *   - Drive folders: archive them — the user does it, or Kogno moves them to
 *     an "_Archive" folder next to them, only when Kogno may write there
 *     (drive.file: it created the folder, or the user picked it);
 *   - infra services and links: listed, to shut down by hand.
 * Nothing happens unless the user ticks it.
 *
 * Pure module.
 */

export const ARCHIVE_FOLDER_NAME = "_Archive"

export type OpenTaskAction = "keep" | "complete" | "move"

export interface ArchiveChecklistInput {
  project: { id: string; name: string; childCount: number }
  openTasks: { id: string; title: string; otherProjectIds: string[] }[]
  resources: { id: string; type: string; label: string | null; url: string | null; value: string | null; externalId: string | null; appAccess: boolean }[]
}

export interface ArchiveChecklist {
  projectId: string
  openTasks: { id: string; title: string; alsoInOtherProjects: boolean }[]
  subProjects: number
  driveFolders: { resourceId: string; label: string; url: string | null; folderId: string | null; canMove: boolean }[]
  infra: { resourceId: string; type: string; label: string; url: string | null }[]
  others: { resourceId: string; type: string; label: string }[]
}

const show = (r: { label: string | null; url: string | null; value: string | null }) => r.label ?? r.url ?? r.value ?? "resource"

export function buildArchiveChecklist(input: ArchiveChecklistInput): ArchiveChecklist {
  const drive = input.resources.filter((r) => r.type === "DRIVE_FOLDER")
  const infra = input.resources.filter((r) => r.type === "INFRA_SERVICE" || r.type === "URL")
  const others = input.resources.filter((r) => !drive.includes(r) && !infra.includes(r))
  return {
    projectId: input.project.id,
    openTasks: input.openTasks.map((t) => ({ id: t.id, title: t.title, alsoInOtherProjects: t.otherProjectIds.length > 0 })),
    subProjects: input.project.childCount,
    driveFolders: drive.map((r) => ({ resourceId: r.id, label: show(r), url: r.url, folderId: r.externalId, canMove: r.appAccess && !!r.externalId })),
    infra: infra.map((r) => ({ resourceId: r.id, type: r.type, label: show(r), url: r.url })),
    others: others.map((r) => ({ resourceId: r.id, type: r.type, label: show(r) })),
  }
}

export function parseOpenTaskAction(v: unknown): OpenTaskAction {
  return v === "complete" || v === "move" ? v : "keep"
}
