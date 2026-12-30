import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { effectiveSensitivity } from "@/server/services/projects"
import { createProjectWithFolder, parseFolderChoice } from "@/server/services/project-create"
import { invalid } from "@/server/services/errors"

export async function GET(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  const archived = req.nextUrl.searchParams.get("archived")

  // ?view=picker: only what the pickers and filters show (useProjects).
  if (req.nextUrl.searchParams.get("view") === "picker") {
    const rows = await prisma.project.findMany({
      where: { workspaceId, archivedAt: null },
      select: {
        id: true, name: true, parentId: true, isFavorite: true,
        people: { select: { personId: true } },
        children: { where: { archivedAt: null }, select: { id: true } },
      },
      orderBy: [{ isFavorite: "desc" }, { createdAt: "desc" }],
    })
    return NextResponse.json(rows)
  }

  const projects = await prisma.project.findMany({
    where: {
      workspaceId,
      ...(archived === "true" ? { archivedAt: { not: null } } : archived === "all" ? {} : { archivedAt: null }),
    },
    include: {
      _count: { select: { tasks: true, notes: true, people: true } },
      // Members (PRJ-04: the card shows their avatars; the task dialog pre-fills them).
      people: { select: { personId: true, person: { select: { id: true, name: true, avatarUrl: true } } }, where: { person: { archivedAt: null } } },
      parent: { select: { sensitivity: true } },
      children: {
        where: { archivedAt: null },
        include: {
          _count: { select: { tasks: true, notes: true, people: true } },
          people: { select: { personId: true, person: { select: { id: true, name: true, avatarUrl: true } } }, where: { person: { archivedAt: null } } },
        },
        orderBy: { name: "asc" },
      },
    },
    orderBy: [{ isFavorite: "desc" }, { createdAt: "desc" }],
  })

  // UNI-06: a NORMAL sub-project shows its parent's level
  return NextResponse.json(
    projects.map((p) => ({
      ...p,
      effectiveSensitivity: effectiveSensitivity(p),
      children: p.children.map((c) => ({ ...c, effectiveSensitivity: effectiveSensitivity({ ...c, parent: p }) })),
    })),
  )
}

/**
 * POST { name, parentId?, personIds?, sensitivity?, emailDomains?, folder }
 * UNI-09: `folder` is required — { mode: "new", parentFolderId? } (default in
 * the dialog: a new Drive folder inside the group's), { mode: "existing",
 * folderId, url?, name?, picked: true } (from the Google Picker) or
 * { mode: "none" }. Errors with `code` scope_missing / not_accessible tell
 * the dialog to ask for the Drive permission or to pick a folder.
 * Response: the project, plus `folder` (what happened to the folder).
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    const { name, description, parentId, personIds, sensitivity, emailDomains, folder } = await readJson(req)
    const choice = parseFolderChoice(folder, { trustPicked: true })
    if (!choice) throw invalid("Choose where the project's files live (folder: new, existing or none)", { code: "folder_required" })
    const { project, folder: created } = await createProjectWithFolder(workspaceId, {
      name: typeof name === "string" ? name : "",
      description: typeof description === "string" ? description : null,
      parentId: typeof parentId === "string" ? parentId : null,
      personIds: Array.isArray(personIds) ? personIds : undefined,
      sensitivity: typeof sensitivity === "string" ? sensitivity : undefined,
      emailDomains: Array.isArray(emailDomains) ? emailDomains.filter((d): d is string => typeof d === "string") : undefined,
    }, choice)
    return NextResponse.json({ ...project, folder: created }, { status: 201 })
  })
}
