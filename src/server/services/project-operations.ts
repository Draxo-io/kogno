/**
 * Project operations service (UNI-08): rename · move to group · promote a
 * sub-project · merge two projects · split one.
 *
 *   planOperation  → the plan (no writes): Kogno changes, the local steps
 *                    (Drive folder, Claude Code memory, .kogno.json) and what
 *                    to fix by hand.
 *   applyOperation → the Kogno side in ONE transaction, journaled, stored as
 *                    a ProjectOperation with what undo needs.
 *   undoOperation  → reverts the Kogno side (another transaction).
 *   operationScript→ the local script (scripts/reorg/apply-op.py) with the
 *                    plan embedded. The server never touches the filesystem.
 */

import type { Prisma } from "@/generated/prisma/client"
import { prisma } from "@/lib/prisma"
import { logJournalEntry } from "@/lib/journal"
import { nameKey, nfc } from "@/lib/project-slug"
import {
  buildOperationPlan, isOperationKind, type FsStep, type OperationPlan, type OpContext, type OpParams, type OpProject, type ProjectOperationKind,
} from "@/lib/project-ops"
import { kognoFileContent } from "@/lib/kogno-file"
import { applyOpScript } from "@/lib/reorg/apply-op-script"
import { driveFolderPath } from "./drive-folders"
import { invalid, notFound, ServiceError } from "./errors"
import { aliasesAfterRename, newProjectSlug, resetProjectNoteEmbeddings, validateParent } from "./projects"

type Tx = Prisma.TransactionClient

const conflict = (message: string) => new ServiceError(409, message)
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x) : [])

/** The request body → typed parameters of `kind` (400 on anything malformed). */
export function parseOpParams(kind: unknown, raw: Record<string, unknown>): OpParams {
  if (!isOperationKind(kind)) throw invalid("kind must be RENAME, MOVE, PROMOTE, MERGE or SPLIT")
  const s = (v: unknown) => (typeof v === "string" ? nfc(v).trim() : "")
  switch (kind) {
    case "RENAME": {
      const name = s(raw.name)
      if (!name) throw invalid("The new name is required")
      return { kind, name }
    }
    case "MOVE": {
      const groupId = s(raw.groupId)
      if (!groupId) throw invalid("Choose a group")
      return { kind, groupId }
    }
    case "PROMOTE":
      return { kind }
    case "MERGE": {
      const intoProjectId = s(raw.intoProjectId)
      if (!intoProjectId) throw invalid("Choose the project to merge into")
      return { kind, intoProjectId }
    }
    case "SPLIT": {
      const name = s(raw.name)
      if (!name) throw invalid("The new project's name is required")
      const taskIds = strList(raw.taskIds)
      const noteIds = strList(raw.noteIds)
      if (taskIds.length + noteIds.length === 0) throw invalid("Pick the tasks or notes that go to the new project")
      return { kind, name, taskIds, noteIds }
    }
  }
}

// ─── Snapshot ──────────────────────────────────────────────

async function loadOpProject(workspaceId: string, id: string, opts: { paths?: boolean } = {}): Promise<OpProject> {
  const p = await prisma.project.findFirst({
    where: { id, workspaceId },
    select: {
      id: true, name: true, slug: true, aliases: true, parentId: true, archivedAt: true,
      parent: { select: { name: true } },
      _count: { select: { children: true, tasks: true, notes: true, people: true, routines: true } },
      resources: { where: { archivedAt: null }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true, type: true, label: true, url: true, value: true, externalId: true, appAccess: true } },
    },
  })
  if (!p) throw notFound("Project not found")
  const driveRows = p.resources.filter((r) => r.type === "DRIVE_FOLDER")
  const paths = opts.paths === false
    ? driveRows.map(() => null)
    : await Promise.all(driveRows.slice(0, 5).map((r) => (r.externalId ? driveFolderPath(workspaceId, r.externalId) : Promise.resolve(null))))
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    aliases: p.aliases ?? [],
    parentId: p.parentId,
    parentName: p.parent?.name ?? null,
    childCount: p._count.children,
    drive: driveRows.map((r, i) => ({ resourceId: r.id, folderId: r.externalId, label: r.label, path: paths[i] ?? null, appAccess: r.appAccess })),
    localFolders: p.resources.filter((r) => r.type === "LOCAL_FOLDER" && r.value).map((r) => r.value!),
    otherResources: p.resources.filter((r) => r.type !== "DRIVE_FOLDER" && r.type !== "LOCAL_FOLDER").map((r) => ({ type: r.type, label: r.label, url: r.url, value: r.value })),
    counts: { tasks: p._count.tasks, notes: p._count.notes, people: p._count.people, routines: p._count.routines },
  }
}

async function loadContext(workspaceId: string, projectId: string, params: OpParams): Promise<OpContext> {
  const project = await loadOpProject(workspaceId, projectId)
  if (params.kind === "MOVE") return { project, group: await loadOpProject(workspaceId, params.groupId) }
  if (params.kind === "MERGE") return { project, target: await loadOpProject(workspaceId, params.intoProjectId) }
  return { project }
}

/** RENAME / MOVE / PROMOTE: the moved folder keeps (or gets) its .kogno.json. */
function withKognoFiles(plan: OperationPlan, project: { id: string; slug: string }): OperationPlan {
  if (plan.kind === "MERGE" || plan.kind === "SPLIT") return plan
  const fs: FsStep[] = []
  for (const step of plan.fs) {
    fs.push(step)
    if (step.op === "mv" && step.to.root === "drive") fs.push({ op: "write_kogno", at: step.to, content: kognoFileContent(project), note: "keeps the folder linked to the project" })
  }
  return { ...plan, fs }
}

// ─── Validation shared by plan and apply ───────────────────

async function validate(workspaceId: string, projectId: string, params: OpParams) {
  const project = await prisma.project.findFirst({ where: { id: projectId, workspaceId }, select: { id: true, name: true, parentId: true, archivedAt: true } })
  if (!project) throw notFound("Project not found")
  if (project.archivedAt) throw invalid("Unarchive the project first")
  switch (params.kind) {
    case "RENAME":
      if (nameKey(params.name) === nameKey(project.name) && nfc(params.name) === project.name) throw invalid("That is already its name")
      break
    case "MOVE":
      if (params.groupId === project.parentId) throw invalid("It is already in that group")
      await validateParent(workspaceId, params.groupId, projectId)
      break
    case "PROMOTE":
      if (!project.parentId) throw invalid("This project is already top-level")
      break
    case "MERGE": {
      if (params.intoProjectId === projectId) throw invalid("A project can't be merged into itself")
      const target = await prisma.project.findFirst({ where: { id: params.intoProjectId, workspaceId }, select: { id: true, parentId: true, archivedAt: true } })
      if (!target || target.archivedAt) throw invalid("The target project was not found (or is archived)")
      if (target.parentId === projectId) throw invalid("Merge into a project outside this group (the target is one of its sub-projects)")
      const children = await prisma.project.count({ where: { workspaceId, parentId: projectId, archivedAt: null } })
      if (children > 0 && target.parentId) throw invalid("This project has sub-projects: merge it into a top-level project, or move its sub-projects first")
      break
    }
    case "SPLIT":
      break
  }
  return project
}

export async function planOperation(workspaceId: string, projectId: string, params: OpParams): Promise<OperationPlan> {
  await validate(workspaceId, projectId, params)
  const ctx = await loadContext(workspaceId, projectId, params)
  return withKognoFiles(buildOperationPlan(ctx, params), ctx.project)
}

// ─── Apply ─────────────────────────────────────────────────

type Undo =
  | { kind: "RENAME"; name: string; aliases: string[]; appliedName: string }
  | { kind: "MOVE" | "PROMOTE"; parentId: string | null; appliedParentId: string | null }
  | {
      kind: "MERGE"; targetId: string
      tasks: { all: string[]; added: string[] }; notes: { all: string[]; added: string[] }; routines: { all: string[]; added: string[] }
      people: { all: { personId: string; role: string | null }[]; added: string[] }
      resourceIds: string[]; childIds: string[]; timelineIds: string[]; extractIds: string[]
      /** TML-01; absent in operations recorded before milestones existed. */
      milestoneIds?: string[]
      targetAliases: string[]; targetDomains: string[]; sourceArchivedAt: string | null; sourceStatus: string
    }
  | { kind: "SPLIT"; createdId: string; taskIds: string[]; noteIds: string[] }

/** Moves join rows of one table from `fromId` to `toId`; returns all moved ids and the ones the target didn't have. */
async function moveLinks(
  tx: Tx,
  table: "taskProject" | "noteProject" | "routineProject",
  key: "taskId" | "noteId" | "routineId",
  fromId: string,
  toId: string,
  only?: string[],
): Promise<{ all: string[]; added: string[] }> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tx[table] as any
  const rows: Record<string, string>[] = await t.findMany({ where: { projectId: fromId, ...(only && { [key]: { in: only } }) }, select: { [key]: true } })
  const all = rows.map((r) => r[key])
  if (all.length === 0) return { all, added: [] }
  const have: Record<string, string>[] = await t.findMany({ where: { projectId: toId, [key]: { in: all } }, select: { [key]: true } })
  const haveSet = new Set(have.map((r) => r[key]))
  const added = all.filter((id) => !haveSet.has(id))
  if (added.length) await t.createMany({ data: added.map((id) => ({ [key]: id, projectId: toId })), skipDuplicates: true })
  await t.deleteMany({ where: { projectId: fromId, [key]: { in: all } } })
  return { all, added }
}

/** Reverse of moveLinks. */
async function restoreLinks(tx: Tx, table: "taskProject" | "noteProject" | "routineProject", key: "taskId" | "noteId" | "routineId", fromId: string, toId: string, moved: { all: string[]; added: string[] }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const t = tx[table] as any
  if (moved.all.length) await t.createMany({ data: moved.all.map((id) => ({ [key]: id, projectId: fromId })), skipDuplicates: true })
  if (moved.added.length) await t.deleteMany({ where: { projectId: toId, [key]: { in: moved.added } } })
}

function mergedAliases(target: { name: string; aliases: string[] }, source: { name: string; slug: string; aliases: string[] }): string[] {
  const out = [...target.aliases]
  const keys = new Set([nameKey(target.name), ...out.map(nameKey)])
  for (const a of [source.name, ...source.aliases, source.slug]) {
    const k = nameKey(a)
    if (!k || keys.has(k)) continue
    keys.add(k)
    out.push(nfc(a).trim())
  }
  return out
}

export interface AppliedOperation {
  operationId: string
  plan: OperationPlan
  /** The project the user should land on (the merge target, the new split project…). */
  projectId: string
  createdProjectId?: string
}

export async function applyOperation(workspaceId: string, projectId: string, params: OpParams): Promise<AppliedOperation> {
  await validate(workspaceId, projectId, params)
  const ctx = await loadContext(workspaceId, projectId, params)
  const splitSlug = params.kind === "SPLIT" ? await newProjectSlug(workspaceId, params.name, ctx.project.parentId) : null

  const result = await prisma.$transaction(async (tx) => {
    const src = await tx.project.findFirst({ where: { id: projectId, workspaceId } })
    if (!src) throw notFound("Project not found")
    let undo: Undo
    let landOn = projectId
    let created: { id: string; slug: string } | null = null

    switch (params.kind) {
      case "RENAME": {
        const aliases = aliasesAfterRename(src.aliases ?? [], src.name, params.name)
        await tx.project.update({ where: { id: projectId }, data: { name: params.name, aliases } })
        undo = { kind: "RENAME", name: src.name, aliases: src.aliases ?? [], appliedName: params.name }
        break
      }
      case "MOVE":
      case "PROMOTE": {
        const parentId = params.kind === "MOVE" ? params.groupId : null
        await tx.project.update({ where: { id: projectId }, data: { parentId } })
        undo = { kind: params.kind, parentId: src.parentId, appliedParentId: parentId }
        break
      }
      case "MERGE": {
        const targetId = params.intoProjectId
        const target = await tx.project.findFirst({ where: { id: targetId, workspaceId } })
        if (!target) throw notFound("Target project not found")
        const tasks = await moveLinks(tx, "taskProject", "taskId", projectId, targetId)
        const notes = await moveLinks(tx, "noteProject", "noteId", projectId, targetId)
        const routines = await moveLinks(tx, "routineProject", "routineId", projectId, targetId)
        // Members keep their role; one the target already has keeps the target's.
        const srcPeople = await tx.projectPerson.findMany({ where: { projectId }, select: { personId: true, role: true } })
        const havePeople = new Set((await tx.projectPerson.findMany({ where: { projectId: targetId }, select: { personId: true } })).map((r) => r.personId))
        const addedPeople = srcPeople.filter((m) => !havePeople.has(m.personId))
        if (addedPeople.length) await tx.projectPerson.createMany({ data: addedPeople.map((m) => ({ projectId: targetId, personId: m.personId, role: m.role })), skipDuplicates: true })
        await tx.projectPerson.deleteMany({ where: { projectId } })
        const resources = await tx.projectResource.findMany({ where: { workspaceId, projectId, archivedAt: null }, select: { id: true } })
        const position = await tx.projectResource.count({ where: { workspaceId, projectId: targetId, archivedAt: null } })
        for (const [i, r] of resources.entries()) await tx.projectResource.update({ where: { id: r.id }, data: { projectId: targetId, position: position + i } })
        const children = await tx.project.findMany({ where: { workspaceId, parentId: projectId }, select: { id: true } })
        if (children.length) await tx.project.updateMany({ where: { workspaceId, id: { in: children.map((c) => c.id) } }, data: { parentId: targetId } })
        const timeline = await tx.timelineEntry.findMany({ where: { workspaceId, projectId }, select: { id: true } })
        if (timeline.length) await tx.timelineEntry.updateMany({ where: { workspaceId, id: { in: timeline.map((t) => t.id) } }, data: { projectId: targetId } })
        const milestones = await tx.milestone.findMany({ where: { workspaceId, projectId }, select: { id: true } })
        if (milestones.length) await tx.milestone.updateMany({ where: { workspaceId, id: { in: milestones.map((m) => m.id) } }, data: { projectId: targetId } })
        const extracts = await tx.noteExtract.findMany({ where: { workspaceId, projectId }, select: { id: true } })
        if (extracts.length) await tx.noteExtract.updateMany({ where: { workspaceId, id: { in: extracts.map((e) => e.id) } }, data: { projectId: targetId } })
        await tx.project.update({
          where: { id: targetId },
          data: {
            aliases: mergedAliases(target, src),
            emailDomains: [...new Set([...(target.emailDomains ?? []), ...(src.emailDomains ?? [])])],
          },
        })
        await tx.project.update({ where: { id: projectId }, data: { archivedAt: new Date(), status: "ARCHIVED" } })
        undo = {
          kind: "MERGE", targetId, tasks, notes, routines,
          people: { all: srcPeople.map((m) => ({ personId: m.personId, role: m.role })), added: addedPeople.map((m) => m.personId) },
          resourceIds: resources.map((r) => r.id), childIds: children.map((c) => c.id),
          timelineIds: timeline.map((t) => t.id), extractIds: extracts.map((e) => e.id), milestoneIds: milestones.map((m) => m.id),
          targetAliases: target.aliases ?? [], targetDomains: target.emailDomains ?? [],
          sourceArchivedAt: src.archivedAt?.toISOString() ?? null, sourceStatus: src.status,
        }
        landOn = targetId
        await logJournalEntry(workspaceId, "ARCHIVED", "PROJECT", projectId, { name: src.name, reason: "merged", mergedInto: targetId }, tx)
        break
      }
      case "SPLIT": {
        const newProject = await tx.project.create({
          data: { workspaceId, name: params.name, slug: splitSlug!, parentId: src.parentId, sensitivity: src.sensitivity, createdVia: "APP" },
        })
        const tasks = await moveLinks(tx, "taskProject", "taskId", projectId, newProject.id, params.taskIds)
        const notes = await moveLinks(tx, "noteProject", "noteId", projectId, newProject.id, params.noteIds)
        created = { id: newProject.id, slug: newProject.slug }
        undo = { kind: "SPLIT", createdId: newProject.id, taskIds: tasks.all, noteIds: notes.all }
        landOn = newProject.id
        await logJournalEntry(workspaceId, "CREATED", "PROJECT", newProject.id, { name: newProject.name, slug: newProject.slug, splitFrom: projectId }, tx)
        break
      }
    }

    const plan = withKognoFiles(buildOperationPlan({ ...ctx, created }, params), ctx.project)
    const op = await tx.projectOperation.create({
      data: {
        workspaceId, projectId, kind: params.kind,
        params: params as unknown as Prisma.InputJsonValue,
        plan: plan as unknown as Prisma.InputJsonValue,
        undo: undo as unknown as Prisma.InputJsonValue,
      },
    })
    await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: src.name, action: "operation", kind: params.kind, operationId: op.id }, tx)
    return { operationId: op.id, plan, projectId: landOn, createdProjectId: created?.id }
  })

  // A new group (or notes moving to another project) can change which notes
  // are restricted (UNI-06): the embedding job re-checks them.
  if (params.kind === "MOVE" || params.kind === "PROMOTE") await resetProjectNoteEmbeddings(workspaceId, projectId)
  if (params.kind === "MERGE") await resetProjectNoteEmbeddings(workspaceId, params.intoProjectId)
  if (params.kind === "SPLIT" && result.createdProjectId) await resetProjectNoteEmbeddings(workspaceId, result.createdProjectId)
  return result
}

// ─── Undo ──────────────────────────────────────────────────

export async function undoOperation(workspaceId: string, operationId: string) {
  const op = await prisma.projectOperation.findFirst({ where: { id: operationId, workspaceId } })
  if (!op) throw notFound("Operation not found")
  if (op.undoneAt) throw conflict("This operation was already undone")
  const undo = op.undo as unknown as Undo
  const projectId = op.projectId

  await prisma.$transaction(async (tx) => {
    const p = await tx.project.findFirst({ where: { id: projectId, workspaceId } })
    if (!p) throw notFound("Project not found")
    switch (undo.kind) {
      case "RENAME":
        if (p.name !== undo.appliedName) throw conflict("The project was renamed again since; rename it by hand")
        await tx.project.update({ where: { id: projectId }, data: { name: undo.name, aliases: undo.aliases } })
        break
      case "MOVE":
      case "PROMOTE":
        if (p.parentId !== undo.appliedParentId) throw conflict("The project was moved again since; move it by hand")
        if (undo.parentId) {
          const parent = await tx.project.findFirst({ where: { id: undo.parentId, workspaceId }, select: { parentId: true } })
          if (!parent) throw conflict("The old group no longer exists")
        }
        await tx.project.update({ where: { id: projectId }, data: { parentId: undo.parentId } })
        break
      case "MERGE": {
        const t = undo.targetId
        await restoreLinks(tx, "taskProject", "taskId", projectId, t, undo.tasks)
        await restoreLinks(tx, "noteProject", "noteId", projectId, t, undo.notes)
        await restoreLinks(tx, "routineProject", "routineId", projectId, t, undo.routines)
        if (undo.people.all.length) {
          await tx.projectPerson.createMany({
            data: undo.people.all.map((m) => ({ projectId, personId: m.personId, role: m.role as Prisma.ProjectPersonCreateManyInput["role"] })),
            skipDuplicates: true,
          })
        }
        if (undo.people.added.length) await tx.projectPerson.deleteMany({ where: { projectId: t, personId: { in: undo.people.added } } })
        if (undo.resourceIds.length) await tx.projectResource.updateMany({ where: { workspaceId, id: { in: undo.resourceIds } }, data: { projectId } })
        if (undo.childIds.length) await tx.project.updateMany({ where: { workspaceId, id: { in: undo.childIds } }, data: { parentId: projectId } })
        if (undo.timelineIds.length) await tx.timelineEntry.updateMany({ where: { workspaceId, id: { in: undo.timelineIds } }, data: { projectId } })
        if (undo.milestoneIds?.length) await tx.milestone.updateMany({ where: { workspaceId, id: { in: undo.milestoneIds } }, data: { projectId } })
        if (undo.extractIds.length) await tx.noteExtract.updateMany({ where: { workspaceId, id: { in: undo.extractIds } }, data: { projectId } })
        await tx.project.update({ where: { id: t }, data: { aliases: undo.targetAliases, emailDomains: undo.targetDomains } })
        await tx.project.update({
          where: { id: projectId },
          data: { archivedAt: undo.sourceArchivedAt ? new Date(undo.sourceArchivedAt) : null, status: undo.sourceStatus as "ACTIVE" | "ARCHIVED" },
        })
        break
      }
      case "SPLIT": {
        const s = undo.createdId
        await restoreLinks(tx, "taskProject", "taskId", projectId, s, { all: undo.taskIds, added: undo.taskIds })
        await restoreLinks(tx, "noteProject", "noteId", projectId, s, { all: undo.noteIds, added: undo.noteIds })
        // Soft delete only: the split-off project is archived, not removed.
        await tx.project.update({ where: { id: s }, data: { archivedAt: new Date(), status: "ARCHIVED" } })
        await logJournalEntry(workspaceId, "ARCHIVED", "PROJECT", s, { reason: "split_undone", operationId }, tx)
        break
      }
    }
    await tx.projectOperation.update({ where: { id: operationId }, data: { undoneAt: new Date() } })
    await logJournalEntry(workspaceId, "EDITED", "PROJECT", projectId, { name: p.name, action: "operation_undone", kind: undo.kind, operationId }, tx)
  })

  if (undo.kind === "MOVE" || undo.kind === "PROMOTE" || undo.kind === "MERGE" || undo.kind === "SPLIT") await resetProjectNoteEmbeddings(workspaceId, projectId)
  return { undone: true, operationId, projectId, localScriptNote: "If you ran the local script, revert it too: python3 apply-op.py --undo <undo file> --apply" }
}

// ─── Reads ─────────────────────────────────────────────────

export async function listOperations(workspaceId: string, projectId: string) {
  const ops = await prisma.projectOperation.findMany({
    where: { workspaceId, OR: [{ projectId }, { undo: { path: ["targetId"], equals: projectId } }, { undo: { path: ["createdId"], equals: projectId } }] },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, kind: true, plan: true, appliedAt: true, undoneAt: true, projectId: true },
  })
  return ops.map((o) => {
    const plan = o.plan as unknown as OperationPlan
    return { id: o.id, kind: o.kind as ProjectOperationKind, title: plan.title, appliedAt: o.appliedAt, undoneAt: o.undoneAt, hasLocalSteps: plan.fs.length > 0, projectId: o.projectId }
  })
}

/** The local script (dry-run by default) with this operation's plan embedded. */
export async function operationScript(workspaceId: string, operationId: string): Promise<{ filename: string; script: string; plan: OperationPlan & { operationId: string } }> {
  const op = await prisma.projectOperation.findFirst({ where: { id: operationId, workspaceId }, select: { id: true, plan: true } })
  if (!op) throw notFound("Operation not found")
  const plan = { ...(op.plan as unknown as OperationPlan), operationId: op.id }
  return { filename: `kogno-op-${op.id}.py`, script: applyOpScript(plan), plan }
}
