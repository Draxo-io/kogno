/**
 * kogno-file.ts
 * UNI-01 / UNI-09: the `.kogno.json` at the root of a project's folder (Drive
 * folder, repository) — the link that tells any agent opening the folder
 * which project it is. The hook (scripts/claude/kogno-context.sh) walks up
 * from the session's folder to find it.
 *
 * Pure module (the workspace host comes from the environment, see app-url.ts).
 */

import { appHost } from "./app-url"

export const KOGNO_FILE_NAME = ".kogno.json"

export interface KognoFile {
  slug: string
  projectId: string
  workspace: string
}

export function kognoFileContent(project: { slug: string; id: string }, workspace = appHost()): KognoFile {
  return { slug: project.slug, projectId: project.id, workspace }
}

/** The file as written: pretty JSON with a final newline. */
export function serialiseKognoFile(file: KognoFile): string {
  return `${JSON.stringify({ slug: file.slug, projectId: file.projectId, workspace: file.workspace }, null, 2)}\n`
}

/** A `.kogno.json` read from disk → its fields, or null when it isn't one. */
export function parseKognoFile(text: string): KognoFile | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>
    if (!v || typeof v !== "object") return null
    const slug = typeof v.slug === "string" ? v.slug.trim() : ""
    const projectId = typeof v.projectId === "string" ? v.projectId.trim() : ""
    if (!slug && !projectId) return null
    return { slug, projectId, workspace: typeof v.workspace === "string" ? v.workspace : appHost() }
  } catch {
    return null
  }
}
