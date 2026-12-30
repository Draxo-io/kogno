/**
 * Project resources service (PRJ-02 / UNI-02): the folders and links of a
 * project — Drive folders first, then any typed resource (Git repo, local
 * folder / Claude Code, URL, infra service, Grist doc, Gmail label, WhatsApp
 * group). Only references are stored; the owner stays elsewhere.
 * Removing one sets archivedAt (soft delete).
 */

import type { CreatedVia } from "@/lib/created-via"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { googleFetch } from "@/lib/google-token"
import {
  defaultResourceLabel, detectResourceType, driveFolderId, isResourceType, RESOURCE_META, RESOURCE_TYPES, type ResourceType,
} from "@/lib/project-resources"
import { nfc } from "@/lib/project-slug"
import { invalid, notFound } from "./errors"

export const MAX_RESOURCES_PER_PROJECT = 50

export interface ResourceInput {
  type?: string | null
  label?: string | null
  url?: string | null
  value?: string | null
  /** Drive folder id (from the Google Picker). */
  externalId?: string | null
  /** UNI-09: Kogno may write in this Drive folder (it created it, or it was picked in the Google Picker). */
  appAccess?: boolean
  createdVia?: CreatedVia
}

const resourceSelect = {
  id: true, projectId: true, type: true, label: true, url: true, value: true, externalId: true, appAccess: true, position: true, createdVia: true, createdAt: true,
} as const

function clean(v: string | null | undefined, max = 2000): string | null {
  const t = typeof v === "string" ? nfc(v).trim() : ""
  return t ? t.slice(0, max) : null
}

/** Validates and completes an input: type from the link when missing, Drive folder id from the URL. */
export function normaliseResourceInput(input: ResourceInput): { type: ResourceType; label: string | null; url: string | null; value: string | null; externalId: string | null } {
  let url = clean(input.url)
  let value = clean(input.value)
  const typed = input.type ? String(input.type).toUpperCase() : null
  if (typed && !isResourceType(typed)) throw invalid(`Invalid resource type: ${input.type} (use ${RESOURCE_TYPES.join(", ")})`)
  // A pasted path in the link field is a value.
  if (url && !/^https?:\/\//i.test(url) && !value) {
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(url)) url = `https://${url}`
    else { value = url; url = null }
  }
  // No type given: guessed from the link; a bare value is a local path.
  const type: ResourceType = (typed as ResourceType | null) ?? (url ? detectResourceType(url) : "LOCAL_FOLDER")
  const meta = RESOURCE_META[type]
  if (meta.input === "url" && !url) throw invalid(`A ${meta.label.toLowerCase()} needs a link`)
  if (meta.input === "value" && !value && !url) throw invalid(`A ${meta.label.toLowerCase()} needs a value`)
  if (!url && !value) throw invalid("A link or a value is required")
  if (url && !/^https?:\/\//i.test(url)) throw invalid("Links must start with http:// or https://")
  const externalId = clean(input.externalId, 200) ?? (type === "DRIVE_FOLDER" ? driveFolderId(url) : null)
  const label = clean(input.label, 200) ?? defaultResourceLabel(type, url, value)
  return { type, label, url, value, externalId }
}

async function ownedProject(workspaceId: string, projectId: string) {
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true, name: true } })
  if (!project) throw notFound()
  return project
}

async function workspaceUserId(workspaceId: string): Promise<string | null> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { userId: true } })
  return ws?.userId ?? null
}

/** The real name of a Drive folder, or null when Drive can't be reached (never throws). */
export async function driveFolderName(workspaceId: string, folderId: string): Promise<string | null> {
  try {
    const userId = await workspaceUserId(workspaceId)
    if (!userId) return null
    const url = new URL(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}`)
    url.searchParams.set("fields", "name")
    url.searchParams.set("supportsAllDrives", "true")
    const res = await googleFetch(userId, url)
    if (!res?.ok) return null
    const data = (await res.json()) as { name?: string }
    return data.name?.trim() || null
  } catch {
    return null
  }
}

/** The project's resources, in order (folders are shown first by the UI). */
export async function listProjectResources(workspaceId: string, projectId: string) {
  await ownedProject(workspaceId, projectId)
  return prisma.projectResource.findMany({
    where: { workspaceId, projectId, archivedAt: null },
    select: resourceSelect,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  })
}

/**
 * Adds a resource. The same link (or value) twice is not duplicated: the
 * existing one comes back (a removed one is restored). A Drive folder without
 * a label gets its real folder name from Drive when possible.
 */
export async function addProjectResource(workspaceId: string, projectId: string, input: ResourceInput) {
  const project = await ownedProject(workspaceId, projectId)
  const r = normaliseResourceInput(input)

  const same = await prisma.projectResource.findFirst({
    where: {
      workspaceId, projectId, type: r.type,
      ...(r.externalId ? { externalId: r.externalId } : r.url ? { url: r.url } : { value: r.value }),
    },
    select: { ...resourceSelect, archivedAt: true },
  })
  const appAccess = r.type === "DRIVE_FOLDER" && input.appAccess === true
  if (same && !same.archivedAt) {
    // Picked again in the Picker: Kogno may now write in it.
    if (appAccess && !same.appAccess) {
      return prisma.projectResource.update({ where: { id: same.id }, data: { appAccess: true }, select: resourceSelect })
    }
    return same
  }

  const count = await prisma.projectResource.count({ where: { workspaceId, projectId, archivedAt: null } })
  if (count >= MAX_RESOURCES_PER_PROJECT) throw invalid(`A project holds at most ${MAX_RESOURCES_PER_PROJECT} folders and links`)

  let label = r.label
  if (!label && r.type === "DRIVE_FOLDER" && r.externalId) label = await driveFolderName(workspaceId, r.externalId)

  const row = same
    ? await prisma.projectResource.update({
        where: { id: same.id },
        data: { archivedAt: null, label: label ?? same.label, position: count, ...(appAccess && { appAccess: true }) },
        select: resourceSelect,
      })
    : await prisma.projectResource.create({
        data: { workspaceId, projectId, ...r, label, appAccess, position: count, createdVia: input.createdVia ?? "APP" },
        select: resourceSelect,
      })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: project.name, action: "resource_added", type: row.type, label: row.label ?? row.url ?? row.value })
  return row
}

/** Renames a resource (its label) — the link itself is replaced by removing and adding. */
export async function updateProjectResource(workspaceId: string, projectId: string, resourceId: string, input: { label?: string | null }) {
  const project = await ownedProject(workspaceId, projectId)
  const existing = await prisma.projectResource.findFirst({ where: { id: resourceId, projectId, workspaceId, archivedAt: null } })
  if (!existing) throw notFound("Resource not found")
  const row = await prisma.projectResource.update({
    where: { id: resourceId },
    data: { ...(input.label !== undefined && { label: clean(input.label, 200) }) },
    select: resourceSelect,
  })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: project.name, action: "resource_renamed", label: row.label })
  return row
}

/** ✕ on a resource: Kogno forgets it (archivedAt); nothing changes in Drive or elsewhere. */
export async function removeProjectResource(workspaceId: string, projectId: string, resourceId: string) {
  const project = await ownedProject(workspaceId, projectId)
  const existing = await prisma.projectResource.findFirst({ where: { id: resourceId, projectId, workspaceId, archivedAt: null } })
  if (!existing) throw notFound("Resource not found")
  await prisma.projectResource.update({ where: { id: resourceId }, data: { archivedAt: new Date() } })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: project.name, action: "resource_removed", type: existing.type, label: existing.label ?? existing.url ?? existing.value })
  return { removed: true }
}

/** Drive folders still shown as a bare link (the ones copied from folderUrl) get their real name. */
export async function refreshDriveFolderNames(workspaceId: string, projectId: string): Promise<number> {
  await ownedProject(workspaceId, projectId)
  const rows = await prisma.projectResource.findMany({
    where: { workspaceId, projectId, archivedAt: null, type: "DRIVE_FOLDER", label: null, externalId: { not: null } },
    select: { id: true, externalId: true },
    take: 10,
  })
  let updated = 0
  for (const r of rows) {
    const name = await driveFolderName(workspaceId, r.externalId!)
    if (!name) continue
    await prisma.projectResource.updateMany({ where: { id: r.id, workspaceId }, data: { label: name } })
    updated++
  }
  return updated
}

/** NOT-18: the Drive folder ids of these projects (for "files of the project's folders first"). */
export async function projectDriveFolderIds(workspaceId: string, projectIds: string[]): Promise<string[]> {
  if (projectIds.length === 0) return []
  const rows = await prisma.projectResource.findMany({
    where: { workspaceId, projectId: { in: projectIds }, archivedAt: null, type: "DRIVE_FOLDER", externalId: { not: null } },
    select: { externalId: true },
    orderBy: { position: "asc" },
    take: 10,
  })
  return [...new Set(rows.map((r) => r.externalId!))]
}
