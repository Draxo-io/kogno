"use client"

import { useState, useEffect, useCallback } from "react"
import { ChevronDown, ChevronUp, Circle, CheckCircle2, CalendarDays, MapPin, Phone, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardHeader, CardTitle, CardContent, CardAction } from "@/components/ui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Separator } from "@/components/ui/separator"
import { NoteEditor } from "./note-editor"
import { noteMarkdown } from "@/lib/note-body"
import { cn } from "@/lib/utils"
import { formatDayMonth } from "@/lib/dates"

interface RelatedNotesSectionProps {
  currentNoteId: string
  noteProjects: { projectId: string; project: { id: string; name: string } }[]
  notePeople: { personId: string; person: { id: string; name: string; threeLetterCode: string } }[]
}

interface NotePreview {
  id: string
  title: string
  date: string | null
  isDraft: boolean
}

interface NoteDetail {
  id: string
  title: string
  date: string | null
  time: string | null
  locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
  locationValue: string | null
  bodyMd: string | null
  body: Record<string, unknown> | null
  isDraft: boolean
  projects: { projectId: string; project: { id: string; name: string } }[]
  people: { personId: string; person: { id: string; name: string; threeLetterCode: string } }[]
  tasks: { id: string; title: string; status: "DONE" | "NOT_DONE" }[]
  annotations: { id: string; text: string; createdAt: string; author?: { name: string } | null }[]
}

export function RelatedNotesSection({
  currentNoteId,
  noteProjects,
  notePeople,
}: RelatedNotesSectionProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [notes, setNotes] = useState<NotePreview[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedNote, setSelectedNote] = useState<NoteDetail | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)

  const projectIds = noteProjects.map((p) => p.projectId)
  const personIds = notePeople.map((p) => p.personId)

  const hasLinks = projectIds.length > 0 || personIds.length > 0

  const fetchNotes = useCallback(async () => {
    setLoading(true)
    try {
      // One request for every project and person (newest first, at most 20).
      const params = new URLSearchParams({ noteId: currentNoteId, projectIds: projectIds.join(","), personIds: personIds.join(",") })
      const res = await fetch(`/api/notes/related?${params}`).catch(() => null)
      const sorted: NotePreview[] = res?.ok ? await res.json() : []
      setNotes(sorted)
    } finally {
      setLoading(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIds.join(","), personIds.join(","), currentNoteId])

  useEffect(() => {
    if (!hasLinks) return
    fetchNotes()
  }, [fetchNotes, hasLinks])

  const openNoteModal = async (noteId: string) => {
    setLoadingDetail(true)
    setModalOpen(true)
    try {
      const res = await fetch(`/api/notes/${noteId}`)
      if (res.ok) setSelectedNote(await res.json())
    } finally {
      setLoadingDetail(false)
    }
  }

  // Nothing to relate to yet. Must come after the hooks: bailing out earlier
  // changed the hook count as soon as the note got its first person, which
  // crashed the page with "rendered more hooks than during the previous render".
  if (!hasLinks) return null

  return (
    <>
      <Card size="sm" className="border-dashed">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs text-muted-foreground font-medium">
            Related Notes
          </CardTitle>
          <CardAction>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6"
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            </Button>
          </CardAction>
        </CardHeader>
        {!collapsed && (
          <CardContent>
            {loading ? (
              <p className="text-xs text-muted-foreground py-1">Loading...</p>
            ) : notes.length === 0 ? (
              <p className="text-xs text-muted-foreground py-1">No related notes found.</p>
            ) : (
              <div className="max-h-[240px] overflow-y-auto space-y-1">
                {notes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => openNoteModal(note.id)}
                    className="w-full flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs text-left hover:bg-accent hover:text-accent-foreground transition-colors"
                  >
                    <span className="shrink-0 text-muted-foreground font-mono">
                      {note.date ? formatDayMonth(note.date) : "--/--"}
                    </span>
                    <span className="flex-1 truncate">{note.title}</span>
                  </button>
                ))}
              </div>
            )}
          </CardContent>
        )}
      </Card>

      {/* Note detail modal */}
      <Dialog open={modalOpen} onOpenChange={(open) => { if (!open) { setModalOpen(false); setSelectedNote(null) } }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          {loadingDetail ? (
            <div className="py-8 text-center text-sm text-muted-foreground">Loading...</div>
          ) : selectedNote ? (
            <NoteModalContent note={selectedNote} />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

// Modal content showing read-only note
function NoteModalContent({ note }: { note: NoteDetail }) {
  const locationIcon =
    note.locationType === "VOICE_CALL" ? <Phone className="h-3.5 w-3.5" /> :
    note.locationType === "VIDEO_CALL" ? <Video className="h-3.5 w-3.5" /> :
    note.locationType === "LOCATION" ? <MapPin className="h-3.5 w-3.5" /> : null

  return (
    <div className="space-y-4">
      <DialogHeader>
        <DialogTitle className="text-base font-semibold leading-tight pr-6">{note.title}</DialogTitle>
      </DialogHeader>

      {/* Metadata */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {note.date && (
          <span className="flex items-center gap-1">
            <CalendarDays className="h-3.5 w-3.5" />
            {formatDayMonth(note.date)}{note.time && ` ${note.time}`}
          </span>
        )}
        {note.locationType && note.locationValue && (
          <span className="flex items-center gap-1">
            {locationIcon}
            {note.locationValue}
          </span>
        )}
        {note.projects.map((p) => (
          <span key={p.projectId} className="rounded-full border px-2 py-0.5">{p.project.name}</span>
        ))}
        {note.people.map((p) => (
          <span key={p.personId}>{p.person.name}</span>
        ))}
      </div>

      {/* Body */}
      {noteMarkdown(note) && (
        <NoteEditor content={noteMarkdown(note)} onChange={() => {}} editable={false} />
      )}

      {/* Tasks */}
      {note.tasks.length > 0 && (
        <>
          <Separator />
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Tasks</p>
            {note.tasks.map((task) => (
              <div key={task.id} className="flex items-center gap-2 text-sm">
                {task.status === "DONE" ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-primary" />
                ) : (
                  <Circle className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40" />
                )}
                <span className={cn("text-xs", task.status === "DONE" && "line-through text-muted-foreground")}>
                  {task.title}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Comments */}
      {note.annotations.length > 0 && (
        <>
          <Separator />
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Comments</p>
            {note.annotations.map((annotation) => (
              <div key={annotation.id} className="rounded-md border px-3 py-2">
                <p className="text-xs text-muted-foreground mb-1">
                  {new Date(annotation.createdAt).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit" })}
                </p>
                <p className="text-sm">{annotation.text}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
