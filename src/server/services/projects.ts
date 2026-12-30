/**
 * Projects service — the one write path for Project (AUD-22).
 */

import { parseFocusSettings } from "./focus"
import type { CreatedVia } from "@/lib/created-via"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { assertOwned } from "@/lib/workspace-guard"
import { addProjectResource } from "./project-resources"
import { baseSlug, nameKey, nfc, normaliseEmailDomains, uniqueSlug } from "@/lib/project-slug"
import { invalid, notFound } from "./errors"
import { effectiveSensitivity, parseSensitivity, type Sensitivity } from "./sensitivity"

export { effectiveSensitivity, isRestrictedNote, parseSensitivity, SENSITIVITIES, type Sensitivity } from "./sensitivity"

type ProjectRow = Awaited<ReturnType<typeof prisma.project.create>>

const PROJECT_STATUSES = ["ACTIVE", "ARCHIVED"] as const
type ProjectStatus = (typeof PROJECT_STATUSES)[number]

function parseStatus(status: unknown): ProjectStatus {
  if (typeof status === "string" && (PROJECT_STATUSES as readonly string[]).includes(status)) return status as ProjectStatus
  throw invalid(`Invalid project status: ${String(status)}`)
}

/** A parent must be in the workspace and top-level (max 2 levels). */
export async function validateParent(workspaceId: string, parentId: string, selfId?: string): Promise<void> {
  if (parentId === selfId) throw invalid("Cannot be its own parent")
  const parent = await prisma.project.findFirst({ where: { id: parentId, workspaceId } })
  if (!parent) throw invalid(selfId ? "Parent not found" : "Parent project not found")
  if (parent.parentId) throw invalid("Cannot nest more than 2 levels")
  if (selfId) {
    // Archived sub-projects (e.g. merged into this one) don't count.
    const hasChildren = await prisma.project.count({ where: { parentId: selfId, workspaceId, archivedAt: null } })
    if (hasChildren > 0) throw invalid("Project with sub-projects cannot become a sub-project")
  }
}

/**
 * UNI-01: a new project's slug — "group/name" for a sub-project — made unique
 * in the workspace (-2, -3…). Set once; never recomputed.
 */
export async function newProjectSlug(workspaceId: string, name: string, parentId?: string | null): Promise<string> {
  const parent = parentId
    ? await prisma.project.findFirst({ where: { id: parentId, workspaceId }, select: { slug: true } })
    : null
  const base = baseSlug(name, parent?.slug)
  const taken = await prisma.project.findMany({
    where: { workspaceId, slug: { startsWith: base } },
    select: { slug: true },
  })
  return uniqueSlug(base, new Set(taken.map((t) => t.slug)))
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: string }).code === "P2002"
}

export const PROJECT_ROLES = ["CLIENT", "PARTNER", "ACCOUNTANT", "LAWYER", "SUPPLIER", "OTHER"] as const
export type ProjectRole = (typeof PROJECT_ROLES)[number]

/** "lawyer" / "Lawyer" / "LAWYER" → LAWYER; "" / null → null; anything else is invalid. */
export function parseRole(role: unknown): ProjectRole | null {
  if (role === null || role === undefined || role === "") return null
  const v = typeof role === "string" ? role.trim().toUpperCase() : ""
  if ((PROJECT_ROLES as readonly string[]).includes(v)) return v as ProjectRole
  throw invalid(`Invalid role: ${String(role)} (use ${PROJECT_ROLES.join(", ").toLowerCase()})`)
}

export interface ProjectInput {
  name: string
  description?: string | null
  parentId?: string | null
  personIds?: string[]
  /** UNI-03: the project's email domains ("acme.pt"). */
  emailDomains?: string[]
  status?: string
  /** UNI-06: NORMAL (default) | CONFIDENTIAL | RESTRICTED. */
  sensitivity?: string
  /** How it was created (APP default; MCP shows a badge). */
  createdVia?: CreatedVia
}

export async function createProject(workspaceId: string, input: ProjectInput): Promise<ProjectRow> {
  const name = nfc(input.name ?? "").trim()
  if (!name) throw invalid("Name is required")
  const personIds = await assertOwned(workspaceId, "person", input.personIds)
  if (input.parentId) await validateParent(workspaceId, input.parentId)

  const data = {
    workspaceId,
    name,
    description: input.description || null,
    parentId: input.parentId || null,
    createdVia: input.createdVia ?? "APP",
    ...(input.emailDomains !== undefined && { emailDomains: normaliseEmailDomains(input.emailDomains) }),
    ...(input.status !== undefined && { status: parseStatus(input.status) }),
    ...(input.sensitivity !== undefined && { sensitivity: parseSensitivity(input.sensitivity) }),
  }
  // Two creations racing for the same slug: the loser takes the next one.
  let project: ProjectRow | null = null
  for (let attempt = 0; !project; attempt++) {
    const slug = await newProjectSlug(workspaceId, name, input.parentId)
    try {
      project = await prisma.project.create({ data: { ...data, slug } })
    } catch (err) {
      if (!isUniqueViolation(err) || attempt >= 2) throw err
    }
  }
  if (personIds.length > 0) {
    await prisma.projectPerson.createMany({
      data: personIds.map((personId) => ({ projectId: project.id, personId })),
      skipDuplicates: true,
    })
  }
  await logJournalEntry(workspaceId, "CREATED", "PROJECT", project.id, { name: project.name, slug: project.slug })
  return project
}

/** UNI-01: a renamed project keeps its old name as an alias (voice and the MCP still find it). */
export function aliasesAfterRename(aliases: string[], oldName: string, newName: string): string[] {
  if (nameKey(oldName) === nameKey(newName)) return aliases
  const keys = new Set(aliases.map(nameKey))
  const next = keys.has(nameKey(oldName)) ? [...aliases] : [...aliases, nfc(oldName).trim()]
  // The new name is the name, not an alias of itself.
  return next.filter((a) => nameKey(a) !== nameKey(newName))
}

export interface ProjectUpdate {
  name?: string
  description?: string | null
  parentId?: string | null
  isFavorite?: boolean
  folderUrl?: string | null
  status?: string
  personIds?: string[]
  /** UNI-06: NORMAL | CONFIDENTIAL | RESTRICTED. */
  sensitivity?: string
  /** UNI-03: replaces the project's email domains. */
  emailDomains?: string[]
  /** FOC-04: the project's goal (see services/focus.ts). */
  focusMinutes?: unknown
  focusUnit?: unknown
  reviewEvery?: unknown
  /** FOC-05: RESERVED | HOURS. */
  focusMode?: unknown
}

export async function updateProject(workspaceId: string, id: string, body: ProjectUpdate): Promise<ProjectRow> {
  const existing = await prisma.project.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()

  const personIds = Array.isArray(body.personIds) ? await assertOwned(workspaceId, "person", body.personIds) : null
  if (body.parentId) await validateParent(workspaceId, body.parentId, id)
  const status = body.status !== undefined ? parseStatus(body.status) : undefined
  const sensitivity = body.sensitivity !== undefined ? parseSensitivity(body.sensitivity) : undefined

  const name = body.name !== undefined ? nfc(body.name).trim() : undefined
  if (name !== undefined && !name) throw invalid("Name is required")

  const project = await prisma.project.update({
    where: { id },
    data: {
      ...(name !== undefined && { name, aliases: aliasesAfterRename(existing.aliases ?? [], existing.name, name) }),
      ...(body.description !== undefined && { description: body.description || null }),
      ...(body.parentId !== undefined && { parentId: body.parentId || null }),
      ...(body.isFavorite !== undefined && { isFavorite: body.isFavorite }),
      ...(body.emailDomains !== undefined && { emailDomains: normaliseEmailDomains(body.emailDomains) }),
      ...(status !== undefined && { status, archivedAt: status === "ARCHIVED" ? new Date() : null }),
      ...(sensitivity !== undefined && { sensitivity }),
      ...parseFocusSettings(body),
    },
  })
  // The old single folder link (PRJ-02) becomes a folder resource.
  if (body.folderUrl) await addProjectResource(workspaceId, id, { url: body.folderUrl })

  // A new level (or a new parent) can change which notes are restricted: let
  // the embedding job re-check them (it clears or fills their vectors).
  const sensitivityChanged = sensitivity !== undefined && sensitivity !== existing.sensitivity
  const parentChanged = body.parentId !== undefined && (body.parentId || null) !== existing.parentId
  if (sensitivityChanged || parentChanged) await resetProjectNoteEmbeddings(workspaceId, id)

  // Full-replace memberships when personIds is provided; members who stay
  // keep their role (UNI-03).
  if (personIds) {
    await prisma.projectPerson.deleteMany({ where: { projectId: id, project: { workspaceId }, personId: { notIn: personIds } } })
    if (personIds.length > 0) {
      await prisma.projectPerson.createMany({
        data: personIds.map((personId) => ({ projectId: id, personId })),
        skipDuplicates: true,
      })
    }
  }

  const event = status === "ARCHIVED" && !existing.archivedAt ? "ARCHIVED" : "EDITED"
  await logJournalEntry(workspaceId, event, "PROJECT", id, { name: project.name })
  return project
}

/** Effective level (UNI-06) of one project: its own, or its parent's when NORMAL. */
export async function getEffectiveSensitivity(workspaceId: string, id: string): Promise<Sensitivity> {
  const project = await prisma.project.findFirst({
    where: { id, workspaceId },
    select: { sensitivity: true, parent: { select: { sensitivity: true } } },
  })
  if (!project) throw notFound()
  return effectiveSensitivity(project)
}

/** Marks the notes of a project and of its sub-projects for the embedding job. */
export async function resetProjectNoteEmbeddings(workspaceId: string, projectId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "Note" n SET "embeddedAt" = NULL
    WHERE n."workspaceId" = ${workspaceId}
      AND EXISTS (
        SELECT 1 FROM "NoteProject" np JOIN "Project" p ON p.id = np."projectId"
        WHERE np."noteId" = n.id AND (p.id = ${projectId} OR p."parentId" = ${projectId})
      )`
}

export async function archiveProject(workspaceId: string, id: string): Promise<ProjectRow> {
  const existing = await prisma.project.findFirst({ where: { id, workspaceId } })
  if (!existing) throw notFound()
  const project = await prisma.project.update({ where: { id }, data: { archivedAt: new Date(), status: "ARCHIVED" } })
  await logJournalEntry(workspaceId, "ARCHIVED", "PROJECT", id, { name: existing.name })
  return project
}

// ─── Members (PRJ-01, UNI-03) ──────────────────────────────

async function ownedProject(workspaceId: string, projectId: string) {
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true, name: true } })
  if (!project) throw notFound()
  return project
}

async function ownedPerson(workspaceId: string, personId: string) {
  const person = await prisma.person.findFirst({ where: { id: personId, workspaceId }, select: { id: true, name: true } })
  if (!person) throw notFound("Person not found")
  return person
}

/** Adds a member (or changes the role of one). `role` undefined keeps the current role. */
export async function addProjectMember(workspaceId: string, projectId: string, personId: string, role?: string | null) {
  const project = await ownedProject(workspaceId, projectId)
  const person = await ownedPerson(workspaceId, personId)
  const parsed = role === undefined ? undefined : parseRole(role)
  const row = await prisma.projectPerson.upsert({
    where: { projectId_personId: { projectId, personId } },
    create: { projectId, personId, role: parsed ?? null },
    update: parsed === undefined ? {} : { role: parsed },
  })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: project.name, action: "member_added", person: person.name, role: row.role })
  return row
}

export async function setProjectMemberRole(workspaceId: string, projectId: string, personId: string, role: string | null) {
  const project = await ownedProject(workspaceId, projectId)
  const existing = await prisma.projectPerson.findFirst({ where: { projectId, personId, project: { workspaceId } } })
  if (!existing) throw notFound("Not a member of this project")
  const row = await prisma.projectPerson.update({
    where: { projectId_personId: { projectId, personId } },
    data: { role: parseRole(role) },
  })
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: project.name, action: "member_role", personId, role: row.role })
  return row
}

/** ✕ on a member: the link goes (the person and the notes stay). A join row, not an entity. */
export async function removeProjectMember(workspaceId: string, projectId: string, personId: string) {
  const project = await ownedProject(workspaceId, projectId)
  const { count } = await prisma.projectPerson.deleteMany({ where: { projectId, personId, project: { workspaceId } } })
  if (count === 0) throw notFound("Not a member of this project")
  await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: project.name, action: "member_removed", personId })
  return { removed: true }
}

// ─── Name resolution (linking by name, used by the MCP tools) ─────

export type ProjectResolution = {
  pick: { id: string; name: string; label: string } | null
  candidates: string[]
}

/**
 * Resolves a typed project name to one active project: an exact name or alias
 * wins, then a single partial match (name or alias). Several partial matches
 * are reported, never guessed. "Parent > Child" (or ›) matches the child
 * within that parent.
 */
export async function resolveProjectByName(workspaceId: string, raw: string): Promise<ProjectResolution> {
  const name = nfc(raw).trim()
  if (!name) return { pick: null, candidates: [] }
  const projects = await prisma.project.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true, name: true, slug: true, aliases: true, parent: { select: { name: true } } },
  })
  const label = (p: (typeof projects)[number]) => (p.parent ? `${p.parent.name} › ${p.name}` : p.name)

  // UNI-01: a slug ("acme/geral") is an exact identity.
  const bySlug = projects.find((p) => p.slug === name.toLowerCase())
  if (bySlug) return { pick: { id: bySlug.id, name: bySlug.name, label: label(bySlug) }, candidates: [label(bySlug)] }

  const sep = name.match(/^(.+?)\s*[>›]\s*(.+)$/)
  const child = nameKey(sep ? sep[2] : name)
  const parentQ = sep ? nameKey(sep[1]) : null

  const rows = projects
    .filter((p) => [p.name, ...p.aliases].some((n) => nameKey(n).includes(child)))
    .filter((p) => !parentQ || (p.parent ? nameKey(p.parent.name).includes(parentQ) : false))
    .map((p) => ({ p, exact: [p.name, ...p.aliases].some((n) => nameKey(n) === child) }))
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.p.name.localeCompare(b.p.name))
    .slice(0, 6)
  const exact = rows.filter((r) => r.exact)
  const pick = exact.length === 1 ? exact[0] : exact.length === 0 && rows.length === 1 ? rows[0] : null
  return {
    pick: pick ? { id: pick.p.id, name: pick.p.name, label: label(pick.p) } : null,
    candidates: rows.map((r) => label(r.p)),
  }
}
