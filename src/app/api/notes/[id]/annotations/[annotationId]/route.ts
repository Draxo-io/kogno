import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getWorkspaceId, getSession } from "@/lib/session"
import { logJournalEntry } from "@/lib/journal"
import { readJson, withServiceErrors } from "@/server/http"
import { invalid, notFound } from "@/server/services/errors"

/** The active annotation, scoped to this note and workspace. */
async function findAnnotation(workspaceId: string, noteId: string, annotationId: string) {
  const note = await prisma.note.findFirst({ where: { id: noteId, workspaceId }, select: { id: true } })
  if (!note) throw notFound()
  // An annotation id from another note (or workspace) is never reachable here.
  const existing = await prisma.noteAnnotation.findFirst({
    where: { id: annotationId, noteId, note: { workspaceId }, archivedAt: null },
  })
  if (!existing) throw notFound("Annotation not found")
  return existing
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; annotationId: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const session = await getSession()
  const { id, annotationId } = await params

  return withServiceErrors(async () => {
    const { text } = await readJson<{ text?: unknown }>(req)
    if (typeof text !== "string" || !text.trim()) throw invalid("text is required")
    const existing = await findAnnotation(workspaceId, id, annotationId)

    // createdAt stays the moment the comment was written.
    const annotation = await prisma.noteAnnotation.update({
      where: { id: existing.id },
      data: { text, authorName: session.user.name || "Unknown" },
    })
    await logJournalEntry(workspaceId, "EDITED", "NOTE", id, { action: "annotation_edited", annotationId })
    return NextResponse.json(annotation)
  })
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; annotationId: string }> }
) {
  const workspaceId = await getWorkspaceId()
  const { id, annotationId } = await params

  return withServiceErrors(async () => {
    const existing = await findAnnotation(workspaceId, id, annotationId)
    // Soft delete: archived, never removed.
    await prisma.noteAnnotation.update({ where: { id: existing.id }, data: { archivedAt: new Date() } })
    await logJournalEntry(workspaceId, "EDITED", "NOTE", id, { action: "annotation_removed", annotationId })
    return NextResponse.json({ success: true })
  })
}
