import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

/**
 * Workspace guard for relation ids received from clients (AUD-07).
 *
 * Every id that a route links to an entity (projectIds, personIds, noteId,
 * taskId, projectId, parentId, ...) must belong to the caller's workspace.
 * Otherwise a caller who knows a foreign id could link it and read its name
 * back through the response's `include`.
 */

export type OwnedModel = "project" | "person" | "task" | "note" | "routine"

export class ForeignIdError extends Error {
  constructor(
    public readonly model: OwnedModel,
    public readonly ids: string[],
  ) {
    super(`Unknown ${model} id(s): ${ids.join(", ")}`)
    this.name = "ForeignIdError"
  }
}

/** Normalise a single id, an id list, null or undefined to a deduped string list. */
export function normalizeIds(ids: unknown): string[] {
  if (ids === null || ids === undefined || ids === "") return []
  const list = Array.isArray(ids) ? ids : [ids]
  const out = new Set<string>()
  for (const id of list) {
    if (typeof id !== "string" || id === "") throw new TypeError("Relation ids must be non-empty strings")
    out.add(id)
  }
  return [...out]
}

async function findOwnedIds(workspaceId: string, model: OwnedModel, ids: string[]): Promise<string[]> {
  const where = { id: { in: ids }, workspaceId }
  const select = { id: true } as const
  let rows: { id: string }[]
  switch (model) {
    case "project": rows = await prisma.project.findMany({ where, select }); break
    case "person": rows = await prisma.person.findMany({ where, select }); break
    case "task": rows = await prisma.task.findMany({ where, select }); break
    case "note": rows = await prisma.note.findMany({ where, select }); break
    case "routine": rows = await prisma.routine.findMany({ where, select }); break
  }
  return rows.map((r) => r.id)
}

/**
 * Throws ForeignIdError unless every id belongs to `workspaceId`.
 * Accepts a single id, a list, null or undefined (empty input is a no-op).
 * Returns the normalised, deduped id list.
 */
export async function assertOwned(workspaceId: string, model: OwnedModel, ids: unknown): Promise<string[]> {
  let list: string[]
  try {
    list = normalizeIds(ids)
  } catch {
    throw new ForeignIdError(model, [])
  }
  if (list.length === 0) return list
  const owned = new Set(await findOwnedIds(workspaceId, model, list))
  const foreign = list.filter((id) => !owned.has(id))
  if (foreign.length > 0) throw new ForeignIdError(model, foreign)
  return list
}

/**
 * Route helper: validates several relation id groups at once.
 * Returns a 400 response when any id is foreign or malformed, otherwise null.
 *
 *   const denied = await rejectForeignIds(workspaceId, { project: projectIds, person: personIds })
 *   if (denied) return denied
 */
export async function rejectForeignIds(
  workspaceId: string,
  checks: Partial<Record<OwnedModel, unknown>>,
): Promise<NextResponse | null> {
  try {
    for (const [model, ids] of Object.entries(checks) as [OwnedModel, unknown][]) {
      await assertOwned(workspaceId, model, ids)
    }
    return null
  } catch (err) {
    if (err instanceof ForeignIdError) {
      return NextResponse.json({ error: `Invalid ${err.model} reference` }, { status: 400 })
    }
    throw err
  }
}
