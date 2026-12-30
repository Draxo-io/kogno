import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { getSession } from "@/lib/session"
import { fetchCalendarEvent, isMeetingEvent, toMeetingCandidates } from "@/lib/calendar"
import { textTail } from "@/lib/meeting-note-payload"
import { noteMarkdown } from "@/lib/note-body"
import { markdownPlainText } from "@/lib/note-markdown-check"
import { getNotificationSettings } from "@/server/services/calendar-suggestions"

/**
 * GET /api/calendar/events/<id> — one event as a note suggestion (the push
 * quick-note screen). When a note already covers it, `existingNote` carries
 * its title and the end of its body as plain text ("Last in the note").
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession()
  const workspaceId = session.user.workspaceId
  if (!workspaceId) return NextResponse.json({ error: "no_workspace" }, { status: 400 })
  const { id } = await params
  const ev = await fetchCalendarEvent(session.user.id, id)
  if (!ev || !isMeetingEvent(ev)) return NextResponse.json({ error: "Event not found" }, { status: 404 })
  const settings = await getNotificationSettings(workspaceId)
  const [meeting] = await toMeetingCandidates(workspaceId, [ev], { timeZone: settings.timeZone })
  let existingNote: { id: string; title: string; tail: string } | null = null
  if (meeting.existingNoteId) {
    const note = await prisma.note.findFirst({
      where: { id: meeting.existingNoteId, workspaceId, archivedAt: null },
      select: { id: true, title: true, bodyMd: true, body: true },
    })
    if (note) existingNote = { id: note.id, title: note.title, tail: textTail(markdownPlainText(noteMarkdown(note))) }
  }
  return NextResponse.json({ meeting, existingNote })
}
