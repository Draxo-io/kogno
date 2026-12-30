/**
 * project-ops.ts
 * UNI-08: reorganising a project is an operation. Each one (rename, move to
 * group, promote a sub-project, merge two projects, split one) first builds a
 * plan with everything that changes:
 *   1. Kogno — name, group, aliases (the old name stays as an alias) — applied
 *      by the server in one transaction, journaled, with undo;
 *   2. Drive — move / rename the folder through Google Drive for desktop (a
 *      local `mv`, synced by Google, no new permission);
 *   3. Claude Code — move the memory directory of the old path (and of its
 *      sub-folders) to the new path, leaving a link at the old one;
 *   4. other resources that do not move by themselves (domain, infra
 *      service, public links) — listed for the user.
 * Steps 2 and 3 are never run by the server: they become a local script
 * (scripts/reorg/apply-op.py, dry-run by default, --apply, undo file, NFC).
 *
 * Pure module: the service loads the snapshot, this builds the plan.
 */

import { nameKey, nfc, safeFolderName } from "./project-slug"

export { safeFolderName }
import { kognoFileContent, type KognoFile } from "./kogno-file"
import { RESOURCE_META, type ResourceType } from "./project-resources"

export const PROJECT_OPERATION_KINDS = ["RENAME", "MOVE", "PROMOTE", "MERGE", "SPLIT"] as const
export type ProjectOperationKind = (typeof PROJECT_OPERATION_KINDS)[number]

export function isOperationKind(v: unknown): v is ProjectOperationKind {
  return typeof v === "string" && (PROJECT_OPERATION_KINDS as readonly string[]).includes(v)
}

export interface OpDriveFolder {
  resourceId: string
  folderId: string | null
  label: string | null
  /** Path inside "My Drive" ("Empreendedorismo/Acme"), when Drive told us; null = unknown. */
  path: string | null
  appAccess: boolean
}

export interface OpProject {
  id: string
  name: string
  slug: string
  aliases: string[]
  parentId: string | null
  parentName: string | null
  childCount: number
  drive: OpDriveFolder[]
  /** LOCAL_FOLDER values (repos, Claude Code folders), as stored. */
  localFolders: string[]
  /** Every other resource: they never move by themselves. */
  otherResources: { type: string; label: string | null; url: string | null; value: string | null }[]
  counts: { tasks: number; notes: number; people: number; routines: number }
}

export type OpParams =
  | { kind: "RENAME"; name: string }
  | { kind: "MOVE"; groupId: string }
  | { kind: "PROMOTE" }
  | { kind: "MERGE"; intoProjectId: string }
  | { kind: "SPLIT"; name: string; taskIds: string[]; noteIds: string[] }

export interface OpContext {
  project: OpProject
  /** MOVE: the target group. */
  group?: OpProject | null
  /** MERGE: the project that stays. */
  target?: OpProject | null
  /** SPLIT, after apply: the new project's identity. */
  created?: { id: string; slug: string } | null
}

/** A place on the user's disk: inside Google Drive for desktop ("drive", relative to My Drive) or an absolute local path. */
export type FsPlace = { root: "drive"; rel: string; driveId?: string | null } | { root: "local"; path: string }

export type FsStep =
  | { op: "mv"; from: FsPlace; to: FsPlace; claude: boolean; note: string }
  | { op: "mkdir"; at: FsPlace; note: string }
  | { op: "write_kogno"; at: FsPlace; content: KognoFile; note: string }

export interface OperationPlan {
  kind: ProjectOperationKind
  projectId: string
  title: string
  /** Human lines for the Kogno side. */
  kogno: string[]
  /** Steps for the local script (empty = nothing to run locally). */
  fs: FsStep[]
  /** What the user fixes by hand. */
  manual: string[]
  /** Reasons a step could not be planned (a folder path Drive didn't give, …). */
  warnings: string[]
}

const basename = (rel: string) => rel.split("/").filter(Boolean).pop() ?? rel
const dirname = (rel: string) => rel.split("/").filter(Boolean).slice(0, -1).join("/")
const join = (...parts: string[]) => parts.filter(Boolean).join("/")
const label = (p: Pick<OpProject, "name" | "parentName">) => (p.parentName ? `${p.parentName} › ${p.name}` : p.name)


const OTHER_RESOURCE_HINT: Partial<Record<ResourceType, string>> = {
  GIT_REPO: "the repository keeps its name; rename it on the host if you want, and update its .kogno.json",
  URL: "links and domains do not move; update DNS or redirects by hand",
  INFRA_SERVICE: "infra services keep running where they are; update their names/paths by hand (and the audit log)",
  GRIST_DOC: "the Grist document keeps its name",
  GMAIL_LABEL: "rename the Gmail label by hand if it carries the project name",
  WHATSAPP_GROUP: "rename the WhatsApp group by hand if it carries the project name",
  CLOUD_FOLDER: "move or rename this cloud folder by hand",
}

function manualFor(p: OpProject): string[] {
  return p.otherResources.map((r) => {
    const name = r.label ?? r.url ?? r.value ?? "resource"
    const meta = RESOURCE_META[r.type as ResourceType]
    const hint = OTHER_RESOURCE_HINT[r.type as ResourceType] ?? "check it by hand"
    return `${meta?.label ?? r.type} “${name}”: ${hint}.`
  })
}

/** Drive moves for each folder of `p` that has a known path; folders without one become warnings. */
function driveMoves(p: OpProject, to: (f: OpDriveFolder & { path: string }) => string | null, note: string, warnings: string[]): FsStep[] {
  const steps: FsStep[] = []
  for (const f of p.drive) {
    const name = f.label ?? f.folderId ?? "folder"
    if (!f.path) {
      warnings.push(`Drive folder “${name}”: Kogno could not read its path in Drive, so the script leaves it alone — move it by hand if needed.`)
      continue
    }
    const target = to({ ...f, path: f.path })
    if (!target || nfc(target) === nfc(f.path)) continue
    steps.push({ op: "mv", from: { root: "drive", rel: f.path, driveId: f.folderId }, to: { root: "drive", rel: target }, claude: true, note })
  }
  return steps
}

export function buildOperationPlan(ctx: OpContext, params: OpParams): OperationPlan {
  const p = ctx.project
  const warnings: string[] = []
  const base = { kind: params.kind, projectId: p.id, warnings }

  switch (params.kind) {
    case "RENAME": {
      const name = nfc(params.name).trim()
      const kogno = [`Rename “${p.name}” → “${name}”.`, `Keep “${p.name}” as an alias (voice and the MCP still find it). The slug stays “${p.slug}”.`]
      // Only folders named like the project follow the new name.
      const fs = driveMoves(p, (f) => (nameKey(basename(f.path)) === nameKey(p.name) ? join(dirname(f.path), safeFolderName(name)) : null), "rename the folder with the project", warnings)
      for (const f of p.drive) {
        if (f.path && nameKey(basename(f.path)) !== nameKey(p.name)) warnings.push(`Drive folder “${basename(f.path)}” is not named after the project, so it keeps its name.`)
      }
      for (const local of p.localFolders) {
        const n = nfc(local).replace(/\/+$/, "")
        if (nameKey(basename(n)) === nameKey(p.name)) {
          fs.push({ op: "mv", from: { root: "local", path: n }, to: { root: "local", path: n.replace(/[^/]+$/, safeFolderName(name)) }, claude: true, note: "rename the local folder with the project" })
        }
      }
      return { ...base, title: `Rename ${label(p)}`, kogno, fs, manual: manualFor(p) }
    }

    case "MOVE": {
      const g = ctx.group
      if (!g) return { ...base, title: `Move ${label(p)}`, kogno: [], fs: [], manual: [], warnings: ["Choose a group."] }
      const kogno = [`Move “${p.name}” from ${p.parentName ? `“${p.parentName}”` : "the top level"} to the group “${g.name}”.`, `The slug stays “${p.slug}”; tasks, notes, people and rules stay linked.`]
      const groupFolder = g.drive.find((f) => f.path)
      let fs: FsStep[] = []
      if (groupFolder?.path) {
        fs = driveMoves(p, (f) => join(groupFolder.path!, basename(f.path)), `move the folder into “${g.name}”`, warnings)
      } else if (p.drive.length > 0) {
        warnings.push(`The group “${g.name}” has no Drive folder Kogno knows the path of: the project's folder stays where it is.`)
      }
      return { ...base, title: `Move ${label(p)} to ${g.name}`, kogno, fs, manual: manualFor(p) }
    }

    case "PROMOTE": {
      const kogno = p.parentId
        ? [`“${p.name}” leaves the group “${p.parentName ?? "?"}” and becomes a top-level project.`, `The slug stays “${p.slug}” (identity, not location).`]
        : []
      if (!p.parentId) warnings.push("This project is already top-level.")
      const fs: FsStep[] = []
      if (p.drive.length > 0) kogno.push("The Drive folder stays where it is (move it later with “Move to group” if you want).")
      return { ...base, title: `Promote ${label(p)}`, kogno, fs, manual: [] }
    }

    case "MERGE": {
      const t = ctx.target
      if (!t) return { ...base, title: `Merge ${label(p)}`, kogno: [], fs: [], manual: [], warnings: ["Choose the project to merge into."] }
      const kogno = [
        `Move into “${label(t)}”: ${p.counts.tasks} task(s), ${p.counts.notes} note(s), ${p.counts.people} member(s), ${p.counts.routines} routine(s), every folder and link${p.childCount ? `, and ${p.childCount} sub-project(s)` : ""}.`,
        `“${t.name}” keeps “${p.name}” and the slug “${p.slug}” as aliases (agents and voice still find it).`,
        `Archive “${p.name}” (nothing is deleted; undo restores it).`,
      ]
      const into = t.drive.find((f) => f.path)
      const fs: FsStep[] = []
      if (into?.path) {
        for (const step of driveMoves(p, (f) => join(into.path!, basename(f.path)), `the folder goes inside “${t.name}”'s folder`, warnings)) {
          fs.push(step)
          if (step.op === "mv") fs.push({ op: "write_kogno", at: step.to, content: kognoFileContent({ slug: t.slug, id: t.id }), note: `the folder now belongs to “${t.name}”` })
        }
      } else if (p.drive.length > 0) {
        warnings.push(`“${t.name}” has no Drive folder Kogno knows the path of: “${p.name}”'s folder stays where it is (it is linked to “${t.name}” in Kogno).`)
      }
      return { ...base, title: `Merge ${label(p)} into ${label(t)}`, kogno, fs, manual: manualFor(p) }
    }

    case "SPLIT": {
      const name = nfc(params.name).trim()
      const kogno = [
        `Create “${name}”${p.parentName ? ` in the group “${p.parentName}”` : ""}${ctx.created ? ` (slug “${ctx.created.slug}”)` : ""}.`,
        `Move ${params.taskIds.length} task(s) and ${params.noteIds.length} note(s) from “${p.name}” to it.`,
        `“${p.name}” keeps everything else.`,
      ]
      const fs: FsStep[] = []
      const home = p.drive.find((f) => f.path)
      if (home?.path) {
        // Next to the source folder (in the same group folder).
        const at: FsPlace = { root: "drive", rel: join(dirname(home.path), safeFolderName(name)) }
        fs.push({ op: "mkdir", at, note: "the new project's folder, next to the source's" })
        if (ctx.created) fs.push({ op: "write_kogno", at, content: kognoFileContent({ slug: ctx.created.slug, id: ctx.created.id }), note: "links the folder to the new project" })
        else warnings.push("The .kogno.json of the new folder is written by the script generated after you apply (it needs the new slug).")
      }
      return { ...base, title: `Split ${label(p)}`, kogno, fs, manual: [] }
    }
  }
}

/** One-line summary of a filesystem step (the plan dialog and the script print the same thing). */
export function describeFsStep(step: FsStep): string {
  const place = (p: FsPlace) => (p.root === "drive" ? `Drive/${p.rel}` : p.path)
  switch (step.op) {
    case "mv": return `move ${place(step.from)} → ${place(step.to)}${step.claude ? " (+ Claude Code memory)" : ""}`
    case "mkdir": return `create folder ${place(step.at)}`
    case "write_kogno": return `write ${place(step.at)}/.kogno.json (${step.content.slug})`
  }
}
