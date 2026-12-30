/**
 * UNI-07: archiving a project with a checklist (src/lib/archive-checklist.ts).
 * Only what the user ticked happens: open tasks marked done or moved to
 * another project, Drive folders Kogno may write in moved to "_Archive". Infra
 * services and links are only listed — they are shut down by hand. Nothing
 * is deleted.
 */

import { prisma } from "@/lib/prisma"
import { buildArchiveChecklist, parseOpenTaskAction, type ArchiveChecklist } from "@/lib/archive-checklist"
import { archiveDriveFolder } from "./drive-folders"
import { invalid, notFound, ServiceError } from "./errors"
import { archiveProject } from "./projects"
import { updateTask } from "./tasks"

export async function getArchiveChecklist(workspaceId: string, projectId: string): Promise<ArchiveChecklist & { projectName: string }> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, workspaceId },
    select: {
      id: true, name: true,
      _count: { select: { children: { where: { archivedAt: null } } } },
      resources: { where: { archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, type: true, label: true, url: true, value: true, externalId: true, appAccess: true } },
    },
  })
  if (!project) throw notFound("Project not found")
  const tasks = await prisma.task.findMany({
    where: { workspaceId, archivedAt: null, status: "NOT_DONE", projects: { some: { projectId } } },
    select: { id: true, title: true, projects: { select: { projectId: true } } },
    orderBy: [{ dueDate: "asc" }, { createdAt: "asc" }],
    take: 200,
  })
  const checklist = buildArchiveChecklist({
    project: { id: project.id, name: project.name, childCount: project._count.children },
    openTasks: tasks.map((t) => ({ id: t.id, title: t.title, otherProjectIds: t.projects.map((p) => p.projectId).filter((id) => id !== projectId) })),
    resources: project.resources,
  })
  return { ...checklist, projectName: project.name }
}

export interface ArchiveRequest {
  /** keep (default) | complete | move */
  tasks?: unknown
  moveToProjectId?: unknown
  /** Drive folder resources to move to "_Archive" (only those Kogno may write in). */
  archiveFolderResourceIds?: unknown
}

export async function archiveWithChecklist(workspaceId: string, projectId: string, req: ArchiveRequest) {
  const checklist = await getArchiveChecklist(workspaceId, projectId)
  const action = parseOpenTaskAction(req.tasks)
  let moveTo: string | null = null
  if (action === "move") {
    moveTo = typeof req.moveToProjectId === "string" ? req.moveToProjectId : null
    if (!moveTo || moveTo === projectId) throw invalid("Choose the project the open tasks move to")
    const target = await prisma.project.findFirst({ where: { id: moveTo, workspaceId, archivedAt: null }, select: { id: true } })
    if (!target) throw invalid("The project to move the tasks to was not found")
  }
  const wanted = new Set(Array.isArray(req.archiveFolderResourceIds) ? req.archiveFolderResourceIds.filter((x): x is string => typeof x === "string") : [])

  // 1. Open tasks.
  let completed = 0
  let moved = 0
  if (action !== "keep") {
    const tasks = await prisma.task.findMany({
      where: { workspaceId, archivedAt: null, status: "NOT_DONE", id: { in: checklist.openTasks.map((t) => t.id) } },
      select: { id: true, projects: { select: { projectId: true } } },
    })
    for (const t of tasks) {
      if (action === "complete") {
        await updateTask(workspaceId, t.id, { status: "DONE" })
        completed++
      } else if (moveTo) {
        const projectIds = [...new Set([...t.projects.map((p) => p.projectId).filter((id) => id !== projectId), moveTo])]
        await updateTask(workspaceId, t.id, { projectIds })
        moved++
      }
    }
  }

  // 2. The project itself.
  await archiveProject(workspaceId, projectId)

  // 3. Drive folders, one by one: a failure is reported, never fatal.
  const drive: { resourceId: string; label: string; moved: boolean; error?: string }[] = []
  for (const f of checklist.driveFolders) {
    if (!wanted.has(f.resourceId)) continue
    if (!f.canMove || !f.folderId) {
      drive.push({ resourceId: f.resourceId, label: f.label, moved: false, error: "Kogno may not move this folder (it didn't create it, and it wasn't picked in Kogno): archive it in Drive." })
      continue
    }
    try {
      await archiveDriveFolder(workspaceId, f.folderId)
      drive.push({ resourceId: f.resourceId, label: f.label, moved: true })
    } catch (err) {
      if (!(err instanceof ServiceError)) throw err
      drive.push({ resourceId: f.resourceId, label: f.label, moved: false, error: err.message })
    }
  }

  return {
    archived: true,
    tasks: { action, completed, moved, kept: action === "keep" ? checklist.openTasks.length : 0 },
    drive,
    // Reminders: nothing is shut down automatically.
    manual: checklist.infra.map((r) => `${r.label}${r.url ? ` (${r.url})` : ""}: shut it down or repoint it by hand (and record it in the infra audit log).`),
  }
}
