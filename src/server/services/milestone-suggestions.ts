/**
 * "Save as milestone?" (TML-02): after a note is saved, whether it looks like
 * a life milestone (prescription, lease or contract, appointment, move) and
 * the one line to offer. Heuristic first; the AI only rewrites that line, and
 * only when a key is configured and the note may leave Kogno (UNI-06). Never
 * saves anything: the user clicks.
 */

import { prisma } from "@/lib/prisma"
import { noteMarkdown } from "@/lib/note-body"
import { parseQuickMilestone, suggestFromNote, type NoteMilestoneSuggestion } from "@/lib/milestones"
import { refineMilestoneLine } from "@/lib/milestone-ai"
import { healthMilestonesEnabled } from "@/lib/features"
import { isRestrictedNote } from "./sensitivity"
import { notFound } from "./errors"
import { workspaceToday } from "./workspace-day"

export type MilestoneSuggestionResult =
  | { suggestion: null; reason: "none" | "already_saved" | "agent_note" }
  | { suggestion: NoteMilestoneSuggestion & { source: "heuristic" | "ai" } }

export async function noteMilestoneSuggestion(workspaceId: string, noteId: string): Promise<MilestoneSuggestionResult> {
  const note = await prisma.note.findFirst({
    where: { id: noteId, workspaceId, archivedAt: null },
    select: {
      id: true, title: true, body: true, bodyMd: true, date: true, source: true,
      projects: { select: { project: { select: { sensitivity: true, parent: { select: { sensitivity: true } } } } } },
    },
  })
  if (!note) throw notFound("Note not found")
  if (note.source === "agent") return { suggestion: null, reason: "agent_note" }

  const saved = await prisma.milestone.findFirst({ where: { workspaceId, archivedAt: null, evidenceType: "NOTE", evidenceRef: noteId }, select: { id: true } })
  if (saved) return { suggestion: null, reason: "already_saved" }

  const today = await workspaceToday(workspaceId)
  const body = noteMarkdown(note)
  const noteDate = note.date ? note.date.toISOString().slice(0, 10) : null
  const found = suggestFromNote({ title: note.title ?? "", body, date: noteDate }, today)
  if (!found) return { suggestion: null, reason: "none" }
  if (found.parsed.category === "HEALTH" && !healthMilestonesEnabled()) return { suggestion: null, reason: "none" }

  // Restricted text — a restricted project's note, or anything about health —
  // never goes to a cloud model.
  const mayUseAi = !isRestrictedNote(note) && found.parsed.category !== "HEALTH"
  if (mayUseAi) {
    const ai = await refineMilestoneLine({ workspaceId, title: note.title ?? "", body, noteDate, heuristic: found.text })
    if (ai && "none" in ai) return { suggestion: null, reason: "none" }
    if (ai) {
      const parsed = parseQuickMilestone(ai.line, today)
      if (parsed) {
        return { suggestion: { reason: found.reason, text: ai.line, parsed: { ...parsed, category: parsed.category ?? found.parsed.category }, source: "ai" } }
      }
    }
  }
  return { suggestion: { ...found, source: "heuristic" } }
}
