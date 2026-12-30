/**
 * UNI-06 — sensitivity per project.
 *
 * NORMAL · CONFIDENTIAL · RESTRICTED. A sub-project whose own level is NORMAL
 * takes its parent's level ("effective sensitivity"); projects nest at most
 * two levels, so one parent hop is enough. A note is restricted when any of
 * its projects is effectively RESTRICTED: its text is never sent to a cloud
 * model (embeddings) and it is found by keyword search only.
 */

import { Prisma } from "@/generated/prisma/client"
import { invalid } from "./errors"

export const SENSITIVITIES = ["NORMAL", "CONFIDENTIAL", "RESTRICTED"] as const
export type Sensitivity = (typeof SENSITIVITIES)[number]

export function parseSensitivity(v: unknown): Sensitivity {
  if (typeof v === "string" && (SENSITIVITIES as readonly string[]).includes(v)) return v as Sensitivity
  throw invalid(`Invalid project sensitivity: ${String(v)}`)
}

export interface SensitivityNode {
  sensitivity: Sensitivity
  parent?: { sensitivity: Sensitivity } | null
}

/** The project's own level, or its parent's when its own is NORMAL. */
export function effectiveSensitivity(project: SensitivityNode): Sensitivity {
  if (project.sensitivity !== "NORMAL") return project.sensitivity
  return project.parent?.sensitivity ?? "NORMAL"
}

/** True when any project linked to the note is effectively RESTRICTED. */
export function isRestrictedNote(note: { projects?: { project: SensitivityNode }[] | null }): boolean {
  return (note.projects ?? []).some((np) => effectiveSensitivity(np.project) === "RESTRICTED")
}

/**
 * SQL predicate, same rule as isRestrictedNote, for the note aliased `n`
 * (raw queries: the embedding job and the hybrid search).
 */
export const restrictedNoteSql = Prisma.sql`EXISTS (
  SELECT 1 FROM "NoteProject" rnp
  JOIN "Project" rp ON rp.id = rnp."projectId"
  LEFT JOIN "Project" rpp ON rpp.id = rp."parentId"
  WHERE rnp."noteId" = n.id
    AND (rp.sensitivity = 'RESTRICTED' OR (rp.sensitivity = 'NORMAL' AND rpp.sensitivity = 'RESTRICTED'))
)`
