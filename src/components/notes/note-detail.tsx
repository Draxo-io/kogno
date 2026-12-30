"use client"

import { openNewProjectDialog } from "@/components/projects/new-project-dialog"
import { useProjects, type ProjectOption } from "@/hooks/use-projects"
import { completeParent, matchProjects, namesExistingProject, newProjectBody } from "@/lib/project-input"
import { McpBadge } from "@/components/ui/mcp-badge"
import { useState, useCallback, useRef, useMemo, useEffect } from "react"
import { PersonOptionLabel } from "@/components/people/person-option-label"
import { rankPeople } from "@/lib/person-hint"
import { useRouter, useSearchParams } from "next/navigation"
import {
  ArrowLeft, MapPin, Phone, Video, Plus, CalendarDays, FileText, CheckSquare, MessageSquare,
  X, Loader2, Pencil, Trash2, Check, FolderOpen, Lock, ExternalLink, CheckCircle, Play, RotateCcw, Archive, Save, MoreHorizontal,
} from "lucide-react"
import { dayOf, localDayString } from "@/lib/follow-ups"
import { persistSnapshot } from "@/lib/note-autosave"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { TimeSelect } from "@/components/ui/time-select"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu"
import { NoteEditor } from "./note-editor"
import { noteMarkdown } from "@/lib/note-body"
import { MeetingTasksSection } from "./meeting-tasks-section"
import { RelatedNotesSection } from "./related-notes-section"
import { RelatedTasksSection } from "./related-tasks-section"
import { NoteMilestonesSection } from "./note-milestones-section"
import { MeetingRecordSection } from "./meeting-record-section"
import { NoteAttachments } from "./note-attachments"
import { NoteViewSwitch, readNoteView, writeNoteView, type NoteView } from "./note-view-switch"
import { GeminiWaiting } from "./gemini-waiting"
import { DictateButton, useDictationInsert } from "@/components/dictation/dictate-button"
import { AgendaMeetingHeader, AgendaSuggestionsBox } from "./agenda-meeting"
import { AgendaRecapBox } from "./agenda-recap-box"
import { appendAgendaPoints } from "@/lib/agenda-points"
import { seriesIdOf } from "@/lib/calendar-series"
import { Avatar } from "@/components/people/person-avatar"
import { PersonConflictBlock, type ConflictCandidate } from "@/components/people/person-conflict"
import { useIsMobile } from "@/hooks/use-is-mobile"
import { focusScrollsIntoView } from "@/hooks/use-keyboard-inset"
import { noteDictationTarget, routeDictation } from "@/lib/dictation"
import { toast } from "@/components/toaster"
import dynamic from "next/dynamic"
import { useNote } from "@/hooks/use-notes"
import { normalizeSearch, projectPath } from "@/lib/utils"
import { classifyContactInput } from "@/lib/contact-input"
import { isUrl, splitPlatform } from "@/lib/meeting-platform"

interface Project {
  id: string
  name: string
}

interface Person {
  id: string
  name: string
  threeLetterCode: string
  email?: string | null
  phone?: string | null
  company?: string | null
  possibleDuplicate?: boolean
  _count?: { notes?: number; tasks?: number; projects?: number }
}

// ── Local draft safety net ───────────────────────────────────
// The editor's only copy of in-progress text used to live in memory. A tab
// discard, a sleeping laptop or a dropped connection destroyed it with no
// trace. Every keystroke is now mirrored to localStorage and only cleared
// once the server confirms the write.
const draftKey = (noteId: string) => `kogno:note-draft:${noteId}`

function writeLocalDraft(noteId: string, markdown: string) {
  try {
    localStorage.setItem(draftKey(noteId), JSON.stringify({ markdown, at: Date.now() }))
  } catch {
    // Private mode or quota exhausted — the network save is still the primary path.
  }
}

function readLocalDraft(noteId: string): { markdown: string; at: number } | null {
  try {
    const raw = localStorage.getItem(draftKey(noteId))
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return typeof parsed?.markdown === "string" ? parsed : null
  } catch {
    return null
  }
}

function clearLocalDraft(noteId: string) {
  try {
    localStorage.removeItem(draftKey(noteId))
  } catch {
    // Nothing to do — a stale draft is offered for restore, never auto-applied.
  }
}

// Mind Elixir touches the DOM: client only, loaded when the Map view opens.
const NoteMindMap = dynamic(() => import("./note-mind-map").then((m) => m.NoteMindMap), {
  ssr: false,
  loading: () => <div className="flex h-[520px] items-center justify-center rounded-lg border text-sm text-muted-foreground">Loading map…</div>,
})

// ============================================================
// MAIN COMPONENT
// ============================================================

export function NoteDetail({ noteId }: { noteId: string }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { note, loading, updateNote, addAnnotation, updateAnnotation, deleteAnnotation, refetch } = useNote(noteId)
  // Notes opens on Meetings (NOT-22): a meeting's note goes back there, any other note to All notes.
  const notesHome = note?.calendarEventId ? "/notes" : "/notes?tab=all"
  const [annotationText, setAnnotationText] = useState("")
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [reviewSaving, setReviewSaving] = useState(false)
  const [recoveredDraft, setRecoveredDraft] = useState<string | null>(null)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [draftSaved, setDraftSaved] = useState(false)
  const [metadataEditing, setMetadataEditing] = useState(false)
  // New notes open unlocked regardless of date — ?new=1 is passed from creation flow
  const [editorUnlocked, setEditorUnlocked] = useState(() => searchParams.get("new") === "1")
  const [finalizeOpen, setFinalizeOpen] = useState(false)
  const [discardPending, setDiscardPending] = useState(false)
  const discardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const commentInputRef = useRef<HTMLInputElement>(null)
  const markdownRef = useRef<HTMLTextAreaElement>(null)
  // VOZ-03: the Text view's editor hands its "insert at the cursor" in here.
  const editorInsertRef = useRef<((text: string) => void) | null>(null)
  const titleInputRef = useRef<HTMLInputElement>(null)
  const isMobile = useIsMobile()

  // NOT-19/20: Text | Markdown | Map, remembered per note on this device.
  const [view, setView] = useState<NoteView>(() => readNoteView(noteId))
  const [editorVersion, setEditorVersion] = useState(0)
  const currentMdRef = useRef<string | null>(null)
  const [markdownText, setMarkdownText] = useState("")
  // What a (re)mounted Text / Map view starts from: state, so render never reads the ref.
  const [viewSeed, setViewSeed] = useState<string | null>(null)
  const switchView = (next: NoteView) => {
    if (next === view) return
    const md = currentMdRef.current ?? (note ? noteMarkdown(note) : "")
    currentMdRef.current = md
    setMarkdownText(md)
    setViewSeed(md)
    setEditorVersion((v) => v + 1)
    setView(next)
    writeNoteView(noteId, next)
  }
  // The first load seeds the Markdown the views share.
  useEffect(() => {
    if (note && currentMdRef.current === null) {
      const md = noteMarkdown(note)
      currentMdRef.current = md
      setMarkdownText(md)
      setViewSeed(md)
    }
  }, [note])

  const isPast = useMemo(() => {
    // NOT-08: a note waiting in "To Review" is not protected — reviewing means editing it.
    if (!note || note.isDraft || !note.date || note.needsReview) return false
    // Note.date is an all-day date (midnight UTC): compare its calendar day
    // with the user's local day.
    return (dayOf(note.date) ?? "") < localDayString()
  }, [note])

  // A protected note (past date, not waiting for review) keeps its body until
  // the user chooses "Edit anyway".
  const editable = !isPast || editorUnlocked
  // VOZ-03: every note offers dictation. An editable one takes it in the body,
  // a protected one in a new comment (never submitted).
  const dictationTarget = noteDictationTarget({ view, editable })

  // All projects/people for autocomplete
  // The shared picker list (refreshed whenever a project is created anywhere),
  // plus what this page just created until that refresh lands.
  const sharedProjects = useProjects()
  const [extraProjects, setAllProjects] = useState<Project[]>([])
  const allProjects = useMemo(() => {
    const ids = new Set(sharedProjects.map((p) => p.id))
    return [...sharedProjects, ...extraProjects.filter((p) => !ids.has(p.id))] as (Project & Partial<ProjectOption>)[]
  }, [sharedProjects, extraProjects])
  const [allPeople, setAllPeople] = useState<Person[]>([])

  // Fetch available projects and people
  useEffect(() => {
    fetch("/api/people").then((r) => r.json()).then(setAllPeople).catch(() => {})
  }, [])

  // ── Debounced body save ──────────────────────────────────────
  // TipTap fires onChange on every keystroke. We debounce saves to
  // avoid racing parallel PATCH requests. The latest body is always
  // kept in a ref so we can flush it synchronously before navigating.
  const latestBodyRef = useRef<string | null>(null)
  const bodyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bodyFlushRef = useRef<(() => Promise<void>) | null>(null)

  // Flush pending saves when navigating away (browser back, sidebar clicks, etc.)
  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (latestBodyRef.current !== null) {
        // Use keepalive fetch so the request survives page unload
        // The local draft stays until a later load confirms the text arrived.
        const bodyMd = latestBodyRef.current
        fetch(`/api/notes/${noteId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bodyMd }),
          keepalive: true,
        }).catch(() => {})
        e.preventDefault()
      }
    }

    window.addEventListener("beforeunload", handleBeforeUnload)
    return () => {
      window.removeEventListener("beforeunload", handleBeforeUnload)
      // Component unmount: flush any pending body save
      if (bodyTimerRef.current) {
        clearTimeout(bodyTimerRef.current)
        bodyTimerRef.current = null
      }
      // A pending discard wins: its own cleanup below deletes the note.
      if (latestBodyRef.current !== null && bodyFlushRef.current && !discardTimerRef.current) {
        bodyFlushRef.current()
      }
    }
  }, [noteId])

  // On mount, surface any draft that outlived a crash/discard without ever
  // being persisted. Never applied silently — the user chooses.
  useEffect(() => {
    if (!note) return
    const local = readLocalDraft(noteId)
    if (!local) return
    if (local.markdown.trim() === noteMarkdown(note).trim()) {
      clearLocalDraft(noteId)
      return
    }
    setRecoveredDraft(local.markdown)
  }, [note, noteId])

  // Stop retrying once the note unmounts.
  useEffect(() => () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
  }, [])

  /**
   * Writes one body snapshot. The pending body and the local draft are only
   * forgotten when the server confirmed the snapshot that is still the latest:
   * a keystroke that arrived while this request was in flight stays pending.
   */
  const persistBody = useCallback(
    (bodyMd: string) =>
      persistSnapshot(latestBodyRef, bodyMd, (md) => updateNote({ bodyMd: md }), () => clearLocalDraft(noteId)),
    [updateNote, noteId]
  )

  const clearBodyTimers = () => {
    if (bodyTimerRef.current) { clearTimeout(bodyTimerRef.current); bodyTimerRef.current = null }
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null }
  }

  const handleBodyChange = useCallback(
    (markdown: string) => {
      latestBodyRef.current = markdown
      currentMdRef.current = markdown
      // Persist locally on every keystroke, before any network call. If the tab
      // is discarded or the machine sleeps mid-meeting, this is what survives.
      writeLocalDraft(noteId, markdown)

      // A new keystroke supersedes both the debounce and a pending retry.
      if (bodyTimerRef.current) clearTimeout(bodyTimerRef.current)
      if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null }

      const doSave = async () => {
        // Always the latest text, also when this runs as a retry.
        const bodyMd = latestBodyRef.current
        if (bodyMd === null) return
        setSaving(true)
        const ok = await persistBody(bodyMd)
        setSaving(false)
        setSaveFailed(!ok)
        if (!ok) {
          // Keep retrying in the background so work isn't stranded when the
          // network comes back and the user has stopped typing.
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
          retryTimerRef.current = setTimeout(doSave, 10000)
        }
      }

      // Store flush function so we can call it immediately before navigation
      bodyFlushRef.current = doSave
      bodyTimerRef.current = setTimeout(doSave, 1500)
    },
    [persistBody, noteId]
  )

  // NOT-22: a suggested point goes to the end of the agenda, in every view.
  const addAgendaPoint = (text: string) => {
    if (!note) return
    const md = appendAgendaPoints(currentMdRef.current ?? noteMarkdown(note), [text])
    currentMdRef.current = md
    setMarkdownText(md)
    setViewSeed(md)
    setEditorVersion((v) => v + 1)
    handleBodyChange(md)
  }

  const dictateMarkdown = useDictationInsert(markdownRef, markdownText, (md) => { setMarkdownText(md); handleBodyChange(md) })
  const dictateComment = useDictationInsert(commentInputRef, annotationText, setAnnotationText)

  /**
   * Saves the pending body and an edited title now (cancelling the debounce
   * and any retry). Returns false when a write failed: the text stays
   * pending and in the local draft.
   */
  const flushPending = async (): Promise<boolean> => {
    clearBodyTimers()
    const saves: Promise<boolean>[] = []
    const bodyMd = latestBodyRef.current
    if (bodyMd !== null) saves.push(persistBody(bodyMd))
    const currentTitle = titleInputRef.current?.value.trim()
    if (currentTitle && currentTitle !== note?.title) saves.push(updateNote({ title: currentTitle }))
    if (saves.length === 0) return true
    const ok = (await Promise.all(saves)).every(Boolean)
    if (!ok) setSaveFailed(true)
    return ok
  }

  // Flush any pending body + title saves before navigating away
  const flushAndNavigate = async (destination: string) => {
    setSaving(true)
    await flushPending()
    setSaving(false)
    router.push(destination)
  }

  const handleTitleBlur = async (e: React.FocusEvent<HTMLInputElement>) => {
    const newTitle = e.target.value.trim()
    if (newTitle && newTitle !== note?.title) {
      await updateNote({ title: newTitle })
    }
  }

  const draftSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handleSaveDraft = async () => {
    setSaving(true)
    const ok = await flushPending()
    setSaving(false)
    if (!ok) return
    setDraftSaved(true)
    if (draftSavedTimerRef.current) clearTimeout(draftSavedTimerRef.current)
    draftSavedTimerRef.current = setTimeout(() => setDraftSaved(false), 2500)
  }
  // "Save" on a published note does the same as "Save draft".
  const handleSaveNote = handleSaveDraft

  const DISCARD_DELAY = 5000

  const handleDiscard = () => {
    setDiscardPending(true)
    discardTimerRef.current = setTimeout(async () => {
      discardTimerRef.current = null
      const res = await fetch(`/api/notes/${noteId}`, { method: "DELETE" }).catch(() => null)
      setDiscardPending(false)
      if (!res?.ok) {
        toast({ message: "Couldn't discard the note. Try again." })
        return
      }
      // Nothing left to save for a discarded note.
      clearBodyTimers()
      latestBodyRef.current = null
      clearLocalDraft(noteId)
      router.push(notesHome)
    }, DISCARD_DELAY)
  }

  const handleUndoDiscard = () => {
    if (discardTimerRef.current) clearTimeout(discardTimerRef.current)
    discardTimerRef.current = null
    setDiscardPending(false)
  }

  // Leaving the page (back arrow, another link, closing the tab) while Undo
  // is still offered completes the discard: the user asked for it, and
  // cancelling it silently left the agenda alive.
  useEffect(() => {
    const onHide = () => {
      if (!discardTimerRef.current) return
      clearTimeout(discardTimerRef.current)
      discardTimerRef.current = null
      if (bodyTimerRef.current) clearTimeout(bodyTimerRef.current)
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
      latestBodyRef.current = null
      clearLocalDraft(noteId)
      fetch(`/api/notes/${noteId}`, { method: "DELETE", keepalive: true }).catch(() => {})
    }
    window.addEventListener("pagehide", onHide)
    return () => {
      window.removeEventListener("pagehide", onHide)
      onHide()
      if (draftSavedTimerRef.current) clearTimeout(draftSavedTimerRef.current)
    }
  }, [noteId])

  const handleArchive = async () => {
    // Flush pending changes, archive, then navigate back
    setSaving(true)
    await flushPending()
    const res = await fetch(`/api/notes/${noteId}`, { method: "DELETE" }).catch(() => null)
    setSaving(false)
    if (!res?.ok) {
      toast({ message: "Couldn't archive the note. Try again." })
      return
    }
    router.push(notesHome)
  }

  /**
   * NOT-09: "Save" confirms the review and goes back (history, or /notes);
   * "Save & next" opens the next note waiting in "To Review".
   */
  const handleReviewSave = async (next: boolean) => {
    if (reviewSaving) return
    setReviewSaving(true)
    await flushPending()
    const ok = await updateNote({ needsReview: false })
    if (!ok) {
      setReviewSaving(false)
      setSaveFailed(true)
      return
    }
    window.dispatchEvent(new Event("kogno:review-changed"))
    const title = note?.title ?? "Note"
    toast({
      message: `Reviewed · ${title}`,
      actions: [{ label: "Undo", onClick: async () => {
        await fetch(`/api/notes/${noteId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ needsReview: true }) })
        window.dispatchEvent(new Event("kogno:review-changed"))
      } }],
    })
    if (next) {
      const res = await fetch("/api/notes?review=1").catch(() => null)
      const waiting: { id: string; date: string | null }[] = res?.ok ? await res.json() : []
      const following = waiting
        .filter((n) => n.id !== noteId)
        .sort((a, b) => (b.date ? new Date(b.date).getTime() : 0) - (a.date ? new Date(a.date).getTime() : 0))[0]
      router.push(following ? `/notes/${following.id}` : "/notes")
      return
    }
    if (window.history.length > 1) router.back()
    else router.push(notesHome)
  }

  const handleAddAnnotation = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!annotationText.trim()) return
    await addAnnotation(annotationText.trim())
    setAnnotationText("")
  }

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  /**
   * VOZ-03 — the header mic. Editable: at the cursor in the body (the Text
   * view's editor, or the Markdown textarea). Protected: into the comment box,
   * focused but not submitted.
   */
  const dictateNote = (text: string) => {
    routeDictation(text, dictationTarget, {
      body: (t) => {
        if (view === "markdown") dictateMarkdown(t)
        else editorInsertRef.current?.(t)
      },
      comment: dictateComment,
      focusComment: () => {
        scrollTo("section-comments")
        commentInputRef.current?.focus()
      },
    })
  }

  if (loading) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Loading note...</div>
  }

  if (!note) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Note not found</div>
  }

  return (
    <div className="flex h-full flex-col">
      {/* Unsaved-changes banner — a failed save used to be completely silent */}
      {saveFailed && (
        <div className="flex items-center gap-2 border-b border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300 md:px-6">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span className="flex-1">
            Couldn&apos;t save. Your text is safe on this device and will be saved
            as soon as the connection is back. Don&apos;t close this tab.
          </span>
        </div>
      )}

      {/* Draft that never reached the server (tab closed, laptop asleep, offline) */}
      {recoveredDraft && (
        <div className="flex flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 md:px-6">
          <span className="flex-1">
            There is unsaved text from this device that never reached the server.
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={async () => {
              const ok = await updateNote({ bodyMd: recoveredDraft })
              if (ok) {
                clearLocalDraft(noteId)
                setRecoveredDraft(null)
                refetch()
              } else {
                setSaveFailed(true)
              }
            }}
          >
            Restore
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 text-xs"
            onClick={() => { clearLocalDraft(noteId); setRecoveredDraft(null) }}
          >
            Discard
          </Button>
        </div>
      )}

      {/* Created by the Meet import: stays in "To Review" until the user saves it */}
      {note.needsReview && (
        <div className="flex flex-wrap items-center gap-2 border-b border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200 md:px-6">
          <Video className="h-4 w-4 shrink-0" />
          <span className="flex-1">
            Imported from Google Meet. Check the title, the people and the project, then save.
          </span>
          <Button
            size="sm"
            className="h-7 text-xs"
            disabled={reviewSaving}
            onClick={() => handleReviewSave(false)}
          >
            {reviewSaving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Check className="mr-1 h-3 w-3" />}
            Save
          </Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={reviewSaving} onClick={() => handleReviewSave(true)}>
            Save &amp; next
          </Button>
        </div>
      )}

      {/* Header */}
      <div className="flex items-center gap-3 border-b px-4 py-3 md:px-6">
        <Button variant="ghost" size="sm" onClick={() => flushAndNavigate(notesHome)}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <input
            ref={titleInputRef}
            defaultValue={note.title}
            onBlur={handleTitleBlur}
            className="w-full bg-transparent text-lg font-semibold outline-none"
          />
        </div>
        <McpBadge record={note} />
        <div className="flex shrink-0 items-center gap-2">
          {draftSaved && <span className="text-xs text-primary font-medium">Saved ✓</span>}
          {saving && !draftSaved && <span className="hidden text-xs text-muted-foreground sm:inline">Saving...</span>}
          {note.archivedAt ? (
            <Button variant="outline" size="sm" onClick={() => updateNote({ archivedAt: null })}>
              Unarchive
            </Button>
          ) : note.isDraft ? (
            <>
              <Button variant="ghost" size="sm" onClick={handleDiscard} disabled={discardPending} className="gap-1.5 text-destructive hover:text-destructive hover:bg-destructive/10">
                <Trash2 className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Discard</span>
              </Button>
              <Button variant="outline" size="sm" onClick={handleSaveDraft} disabled={saving} className="gap-1.5">
                <Check className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Save Agenda</span>
              </Button>
              <Button size="sm" onClick={() => setFinalizeOpen(true)} className="gap-1.5">
                <Play className="h-4 w-4" /> Start
              </Button>
            </>
          ) : (
            <>
              {/* NOT-08: an imported note has one Save, in the review strip above. */}
              {!note.needsReview && (
                <>
                  <Button size="sm" onClick={handleSaveNote} disabled={saving} className="gap-1.5">
                    <Save className="h-3.5 w-3.5" /> Save
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => flushAndNavigate(notesHome)} disabled={saving} className="gap-1.5">
                    <CheckCircle className="h-3.5 w-3.5" /> Done
                  </Button>
                </>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground outline-none cursor-pointer"
                  disabled={saving}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  <DropdownMenuItem
                    className="gap-2 text-muted-foreground"
                    onClick={async () => {
                      await updateNote({ isDraft: true, date: null, time: null })
                      flushAndNavigate(notesHome)
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Convert to Agenda
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="gap-2 text-destructive focus:text-destructive"
                    onClick={handleArchive}
                  >
                    <Archive className="h-3.5 w-3.5" /> Archive note
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </div>

      {/* Mobile section nav — visible below lg */}
      <div className="sticky top-0 z-10 flex gap-1 border-b bg-background/95 backdrop-blur px-4 py-1.5 lg:hidden">
        <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => scrollTo("section-notes")}>
          <FileText className="h-3.5 w-3.5" /> Notes
        </Button>
        <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => scrollTo("section-tasks")}>
          <CheckSquare className="h-3.5 w-3.5" /> Tasks
        </Button>
        {(!note.isDraft || note.annotations.length > 0) && (
          <Button variant="ghost" size="sm" className="h-7 text-xs gap-1" onClick={() => scrollTo("section-comments")}>
            <MessageSquare className="h-3.5 w-3.5" /> Comments
          </Button>
        )}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {/* Metadata — full width */}
        <div className="mx-auto max-w-7xl p-4 md:p-6 pb-0">
          {note.isDraft ? (
            metadataEditing ? (
              <NoteMetadataEdit
                note={note}
                allProjects={allProjects}
                allPeople={allPeople}
                onUpdate={updateNote}
                onProjectsChange={setAllProjects}
                onPeopleChange={setAllPeople}
                onDone={() => setMetadataEditing(false)}
              />
            ) : note.calendarEventId ? (
              <AgendaMeetingHeader
                note={note}
                onUpdate={updateNote}
                onEditDetails={() => setMetadataEditing(true)}
                onStart={() => setFinalizeOpen(true)}
              />
            ) : (
              <DraftBanner
                onEditDetails={() => setMetadataEditing(true)}
                onFinalize={() => setFinalizeOpen(true)}
              />
            )
          ) : metadataEditing ? (
            <NoteMetadataEdit
              note={note}
              allProjects={allProjects}
              allPeople={allPeople}
              onUpdate={updateNote}
              onProjectsChange={setAllProjects}
              onPeopleChange={setAllPeople}
              onDone={() => setMetadataEditing(false)}
            />
          ) : (
            <NoteMetadataView note={note} onEdit={() => setMetadataEditing(true)} />
          )}
        </div>

        {/* Two-column layout */}
        <div className="mx-auto max-w-7xl px-4 md:px-6 pb-6 pt-4 lg:flex lg:gap-6">
          {/* LEFT: Editor + Annotations */}
          <div className="flex-1 min-w-0 space-y-6">
            <div id="section-notes" className="scroll-mt-14 min-h-[400px]">
              {isPast && !editorUnlocked && (
                <div className="mb-3 flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm dark:border-amber-800 dark:bg-amber-950/20">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-amber-800 dark:text-amber-300">This note is protected</p>
                    <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                      This note is from a past date. We recommend keeping the original content as-is and using comments to add new context or follow-ups.
                    </p>
                    <div className="mt-2 flex gap-3">
                      <button
                        type="button"
                        onClick={() => setEditorUnlocked(true)}
                        className="text-xs text-amber-700 underline underline-offset-2 hover:text-amber-900 dark:text-amber-400 dark:hover:text-amber-200"
                      >
                        Edit anyway
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          scrollTo("section-comments")
                          setTimeout(() => commentInputRef.current?.focus(), 350)
                        }}
                        className="text-xs font-medium text-amber-800 underline underline-offset-2 hover:text-amber-900 dark:text-amber-300 dark:hover:text-amber-200"
                      >
                        Add a comment
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {note.isDraft && !note.archivedAt && !note.needsReview && (
                <AgendaRecapBox noteId={note.id} linksKey={[...note.people.map((p) => p.personId), ...note.projects.map((p) => p.projectId)].join(",")} />
              )}
              <div className="mb-2 flex items-center justify-end gap-2">
                {/* VOZ-03: one mic, in the header, for every note — the Map view has no cursor */}
                {dictationTarget === "comment" && (
                  <p className="mr-auto text-[11.5px] leading-tight text-muted-foreground" data-testid="dictate-comment-hint">
                    This note is protected — your dictation goes to a comment
                  </p>
                )}
                {dictationTarget && (
                  <DictateButton
                    onText={dictateNote}
                    label={dictationTarget === "comment" ? "Dictate a comment" : "Dictate"}
                  />
                )}
                <NoteViewSwitch value={view} onChange={switchView} />
              </div>
              {view === "text" && (
                <NoteEditor key={`${note.id}:${editorVersion}`} content={viewSeed ?? noteMarkdown(note)} onChange={handleBodyChange} editable={editable} insertRef={editorInsertRef} />
              )}
              {view === "markdown" && (
                <textarea
                  ref={markdownRef}
                  value={markdownText}
                  readOnly={!editable}
                  onChange={(e) => { setMarkdownText(e.target.value); handleBodyChange(e.target.value) }}
                  spellCheck={false}
                  className="min-h-[400px] w-full resize-y rounded-lg border bg-background p-4 font-mono text-[13px] leading-relaxed outline-none focus:ring-1 focus:ring-ring"
                  data-testid="note-markdown"
                />
              )}
              {view === "map" && (
                <NoteMindMap
                  key={`${note.id}:${editorVersion}`}
                  markdown={viewSeed ?? noteMarkdown(note)}
                  title={note.title}
                  readOnly={isMobile || !editable}
                  onChange={handleBodyChange}
                />
              )}
            </div>

            {note.isDraft && !note.archivedAt && seriesIdOf(note.calendarEventId) && (
              <AgendaSuggestionsBox noteId={note.id} onAdd={addAgendaPoint} />
            )}

            <GeminiWaiting note={note} onArrived={refetch} />

            <NoteAttachments noteId={note.id} initial={note.attachments} />

            {note.meetingRecords?.map((record) => (
              <MeetingRecordSection
                key={record.id}
                note={note}
                record={record}
                allProjects={allProjects}
                allPeople={allPeople}
                onRefetch={refetch}
              />
            ))}

            {/* A draft shows its comments too (e.g. added from the quick meeting screen) */}
            {(!note.isDraft || note.annotations.length > 0) && (
              <>
                <Separator />

                <section id="section-comments" className="scroll-mt-14">
                  <h3 className="mb-3 text-sm font-semibold">Comments</h3>

                  {note.annotations.length > 0 && (
                    <div className="mb-3 space-y-1.5">
                      {note.annotations.map((ann) => (
                        <AnnotationItem
                          key={ann.id}
                          annotation={ann}
                          onUpdate={updateAnnotation}
                          onDelete={deleteAnnotation}
                        />
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleAddAnnotation} className="flex gap-2">
                    <div className="relative flex-1">
                      <Input
                        ref={commentInputRef}
                        value={annotationText}
                        onChange={(e) => setAnnotationText(e.target.value)}
                        placeholder="Add a comment..."
                        onFocus={focusScrollsIntoView}
                        className="pr-9"
                      />
                      <DictateButton onText={dictateComment} size="xs" className="absolute right-1.5 top-1/2 -translate-y-1/2" label="Dictate a comment" />
                    </div>
                    <Button type="submit" size="sm" disabled={!annotationText.trim()}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </form>
                </section>
              </>
            )}
          </div>

          {/* RIGHT: Tasks (side by side on desktop, below on mobile) */}
          <div id="section-tasks" className="scroll-mt-14 lg:w-[320px] lg:shrink-0 space-y-4 mt-6 lg:mt-0">
            <MeetingTasksSection
              noteId={noteId}
              noteTasks={note.tasks}
              noteProjects={note.projects}
              notePeople={note.people}
              allProjects={allProjects}
              allPeople={allPeople}
              onRefetch={refetch}
              disabled={note.isDraft}
            />
            <RelatedNotesSection
              currentNoteId={noteId}
              noteProjects={note.projects}
              notePeople={note.people}
            />
            <RelatedTasksSection
              noteProjects={note.projects}
              notePeople={note.people}
              excludeTaskIds={note.tasks.map((t: { id: string }) => t.id)}
              allProjects={allProjects}
              allPeople={allPeople}
              onRefetch={refetch}
            />
            {/* Last: the least used box. Replaces the "Save as milestone?" guess. */}
            <NoteMilestonesSection noteId={noteId} noteProjects={note.projects} />
          </div>
        </div>
      </div>

      <FinalizeDialog
        open={finalizeOpen}
        note={note}
        allProjects={allProjects}
        allPeople={allPeople}
        onConfirm={async (data) => {
          await updateNote(data)
          setFinalizeOpen(false)
        }}
        onCancel={() => setFinalizeOpen(false)}
      />

      {/* Discard undo toast */}
      {discardPending && (
        <div className="fixed bottom-[136px] left-4 right-4 z-50 flex justify-end md:bottom-6 md:left-auto md:right-6">
          <div className="flex w-full max-w-[300px] flex-col overflow-hidden rounded-lg border border-border bg-popover shadow-lg">
            <div className="flex items-center gap-2.5 px-3 py-2.5">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-destructive/10">
                <Trash2 className="h-3 w-3 text-destructive" />
              </span>
              <span className="flex-1 truncate text-[13px] font-medium text-foreground">
                Agenda discarded
              </span>
              <button
                onClick={handleUndoDiscard}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-primary hover:bg-accent transition-colors"
              >
                <RotateCcw className="h-3 w-3" />
                Undo
              </button>
              <button
                onClick={() => setDiscardPending(false)}
                className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="h-[2px] w-full bg-muted origin-left" style={{ animation: `shrink-x ${DISCARD_DELAY}ms linear forwards` }} />
          </div>
        </div>
      )}
    </div>
  )
}

// ============================================================
// METADATA VIEW (compact, read-only)
// ============================================================

function NoteMetadataView({
  note,
  onEdit,
}: {
  note: {
    date: string | null
    time: string | null
    locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
    locationValue: string | null
    locationLink?: string | null
    projects: { projectId: string; project: { id: string; name: string } }[]
    people: { personId: string; person: { id: string; name: string; threeLetterCode: string; avatarUrl?: string | null } }[]
  }
  onEdit: () => void
}) {
  const hasAny = note.date || note.locationType || note.projects.length > 0 || note.people.length > 0

  if (!hasAny) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="flex w-full items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground hover:bg-accent transition-colors"
      >
        <Pencil className="h-3.5 w-3.5" />
        Add note details...
      </button>
    )
  }

  const formatDate = (d: string) => {
    try {
      const raw = d.includes("T") ? d : d + "T00:00:00"
      return new Date(raw).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    } catch {
      return d
    }
  }

  const locationIcon = note.locationType === "LOCATION"
    ? <MapPin className="h-3.5 w-3.5" />
    : note.locationType === "VOICE_CALL"
    ? <Phone className="h-3.5 w-3.5" />
    : note.locationType === "VIDEO_CALL"
    ? <Video className="h-3.5 w-3.5" />
    : null

  const locationLabel = note.locationType === "LOCATION"
    ? "In-person"
    : note.locationType === "VOICE_CALL"
    ? "Voice call"
    : note.locationType === "VIDEO_CALL"
    ? "Video call"
    : null

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      {/* Date + time */}
      {note.date && (
        <span className="flex items-center gap-1 text-muted-foreground">
          <CalendarDays className="h-3.5 w-3.5" />
          {formatDate(note.date)}
          {note.time && <span>· {note.time}</span>}
        </span>
      )}

      {/* Location */}
      {note.locationType && (
        <span className="flex items-center gap-1 text-muted-foreground">
          {locationIcon}
          {/* NOT-15: an old note may hold the link where the platform name belongs. */}
          {splitPlatform(note.locationValue, note.locationLink).platform || note.locationValue || locationLabel}
          {(note.locationLink || isUrl(note.locationValue)) && (
            <a href={note.locationLink || note.locationValue!} target="_blank" rel="noopener noreferrer" className="hover:text-foreground" title="Open the meeting link">
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </span>
      )}

      {/* Projects */}
      {note.projects.map((p) => (
        <Badge key={p.projectId} variant="outline" className="text-xs gap-1">
          <FolderOpen className="h-3 w-3" />
          {projectPath(p.project)}
        </Badge>
      ))}

      {/* People — avatar and name (TSK-14) */}
      {note.people.map((p) => (
        <Badge key={p.personId} variant="secondary" className="gap-1 pl-0.5 text-xs">
          <Avatar person={p.person} size={16} ring={false} />
          {p.person.name}
        </Badge>
      ))}

      {/* Edit button */}
      <Button variant="ghost" size="icon" className="h-6 w-6 ml-auto shrink-0" onClick={onEdit}>
        <Pencil className="h-3.5 w-3.5" />
      </Button>
    </div>
  )
}

// ============================================================
// METADATA EDIT (full form with autocomplete)
// ============================================================

function NoteMetadataEdit({
  note,
  allProjects,
  allPeople,
  onUpdate,
  onProjectsChange,
  onPeopleChange,
  onDone,
}: {
  note: {
    date: string | null
    time: string | null
    locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
    locationValue: string | null
    isDraft: boolean
    projects: { projectId: string; project: { id: string; name: string } }[]
    people: { personId: string; person: { id: string; name: string; threeLetterCode: string } }[]
  }
  allProjects: Project[]
  allPeople: Person[]
  onUpdate: (data: Record<string, unknown>) => Promise<unknown>
  onProjectsChange: (projects: Project[]) => void
  onPeopleChange: (people: Person[]) => void
  onDone: () => void
}) {
  const [date, setDate] = useState(note.date ? note.date.split("T")[0] : "")
  const [time, setTime] = useState(note.time || "")
  const [locationType, setLocationType] = useState(note.locationType || "")
  const [locationValue, setLocationValue] = useState(note.locationValue || "")
  const [geoLoading, setGeoLoading] = useState(false)

  // Project autocomplete
  const [projectQuery, setProjectQuery] = useState("")
  const [projectDropdownOpen, setProjectDropdownOpen] = useState(false)
  const [creatingProject, setCreatingProject] = useState(false)
  const projectInputRef = useRef<HTMLInputElement>(null)
  const projectDropdownRef = useRef<HTMLDivElement>(null)

  // People autocomplete
  const [personQuery, setPersonQuery] = useState("")
  const [personDropdownOpen, setPersonDropdownOpen] = useState(false)
  const [creatingPerson, setCreatingPerson] = useState(false)
  // Contacts the server found too close to the name typed: pick one, or create anyway.
  const [personCandidates, setPersonCandidates] = useState<ConflictCandidate[]>([])
  const [conflictName, setConflictName] = useState("")
  const [personError, setPersonError] = useState<string | null>(null)
  const personInputRef = useRef<HTMLInputElement>(null)
  const personDropdownRef = useRef<HTMLDivElement>(null)

  const selectedProjectIds = new Set(note.projects.map((p) => p.projectId))
  const selectedPeopleIds = new Set(note.people.map((p) => p.personId))

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        projectDropdownRef.current && !projectDropdownRef.current.contains(e.target as Node) &&
        projectInputRef.current && !projectInputRef.current.contains(e.target as Node)
      ) {
        setProjectDropdownOpen(false)
      }
      if (
        personDropdownRef.current && !personDropdownRef.current.contains(e.target as Node) &&
        personInputRef.current && !personInputRef.current.contains(e.target as Node)
      ) {
        setPersonDropdownOpen(false)
      }
    }
    document.addEventListener("mousedown", handleClick)
    return () => document.removeEventListener("mousedown", handleClick)
  }, [])

  const filteredProjects = useMemo(
    () => (projectQuery.trim() ? matchProjects(projectQuery, allProjects) : allProjects).filter((p) => !selectedProjectIds.has(p.id)),
    [allProjects, selectedProjectIds, projectQuery],
  )

  const queryMatchesExact = useMemo(() => namesExistingProject(projectQuery, allProjects), [allProjects, projectQuery])

  const filteredPeople = useMemo(() => {
    const q = normalizeSearch(personQuery)
    return rankPeople(allPeople.filter(
      (p) => !selectedPeopleIds.has(p.id) && normalizeSearch(p.name).includes(q)
    ))
  }, [allPeople, selectedPeopleIds, personQuery])

  const personQueryMatchesExact = useMemo(() => {
    const q = normalizeSearch(personQuery.trim())
    return allPeople.some((p) => normalizeSearch(p.name) === q)
  }, [allPeople, personQuery])

  // Handlers
  const handleDateChange = async (val: string) => {
    setDate(val)
    await onUpdate({ date: val || null })
  }

  const handleTimeChange = async (val: string) => {
    setTime(val)
    await onUpdate({ time: val || null })
  }

  const handleLocationTypeChange = async (val: string) => {
    setLocationType(val)
    await onUpdate({ locationType: val || null })
  }

  const handleLocationValueBlur = async () => {
    if (locationValue !== (note.locationValue || "")) {
      await onUpdate({ locationValue: locationValue || null })
    }
  }

  const addProject = async (projectId: string) => {
    const newIds = [...note.projects.map((p) => p.projectId), projectId]
    await onUpdate({ projectIds: newIds })
    setProjectQuery("")
    setProjectDropdownOpen(false)
  }

  const removeProject = async (projectId: string) => {
    const newIds = note.projects.map((p) => p.projectId).filter((id) => id !== projectId)
    await onUpdate({ projectIds: newIds })
  }

  const createAndAddProject = async () => {
    const name = projectQuery.trim()
    if (!name) return
    setCreatingProject(true)
    try {
      // UNI-09: the full dialog, with "Where do the files live?".
      const p = await openNewProjectDialog(newProjectBody(name, allProjects))
      if (p) {
        const parent = p.parentId ? allProjects.find((x) => x.id === p.parentId) : null
        const newProject = { id: p.id, name: parent ? `${parent.name} › ${p.name}` : p.name } as Project
        onProjectsChange([newProject, ...allProjects])
        const newIds = [...note.projects.map((p) => p.projectId), newProject.id]
        await onUpdate({ projectIds: newIds })
        setProjectQuery("")
        setProjectDropdownOpen(false)
      }
    } finally {
      setCreatingProject(false)
    }
  }

  const addPerson = async (personId: string) => {
    const newIds = [...note.people.map((p) => p.personId), personId]
    await onUpdate({ personIds: newIds })
    setPersonQuery("")
    setPersonDropdownOpen(false)
  }

  const removePerson = async (personId: string) => {
    const newIds = note.people.map((p) => p.personId).filter((id) => id !== personId)
    await onUpdate({ personIds: newIds })
  }

  const createAndAddPerson = async (force = false, typed?: string) => {
    const raw = (typed ?? personQuery).trim()
    if (!raw) return
    setCreatingPerson(true)
    setPersonError(null)
    try {
      // A typed phone or email belongs in its own field. Sending it as the name
      // left the contact with an empty phone and bypassed duplicate detection.
      const res = await fetch(force ? "/api/people?force=1" : "/api/people", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(classifyContactInput(raw)),
      })
      if (res.status === 409) {
        // The name is close to an existing contact ("Fernando" ⊂ "Fernando
        // David"), so the server lists it instead of creating a likely
        // duplicate. This response used to be ignored and the button looked dead.
        const data = await res.json().catch(() => ({}))
        setConflictName(raw)
        setPersonCandidates((data.candidates ?? []) as ConflictCandidate[])
        setPersonDropdownOpen(false)
        return
      }
      if (!res.ok) {
        setPersonError("Couldn't create the contact. Try again.")
        return
      }
      setPersonCandidates([])
      const newPerson: Person = await res.json()
      onPeopleChange([newPerson, ...allPeople])
      const newIds = [...note.people.map((p) => p.personId), newPerson.id]
      await onUpdate({ personIds: newIds })
      setPersonQuery("")
      setPersonDropdownOpen(false)
    } finally {
      setCreatingPerson(false)
    }
  }

  const fetchGeolocation = async () => {
    if (!navigator.geolocation) return
    setGeoLoading(true)
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json&addressdetails=1`,
            { headers: { "Accept-Language": "pt-BR,pt,en" } }
          )
          if (res.ok) {
            const data = await res.json()
            const addr = data.address
            const parts = [
              addr.road, addr.house_number,
              addr.suburb || addr.neighbourhood,
              addr.city || addr.town || addr.village,
            ].filter(Boolean)
            const val = parts.join(", ") || data.display_name || `${latitude}, ${longitude}`
            setLocationValue(val)
            await onUpdate({ locationValue: val })
          } else {
            const val = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
            setLocationValue(val)
            await onUpdate({ locationValue: val })
          }
        } catch {
          const val = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
          setLocationValue(val)
          await onUpdate({ locationValue: val })
        }
        setGeoLoading(false)
      },
      () => setGeoLoading(false),
      { enableHighAccuracy: true, timeout: 10000 }
    )
  }

  return (
    <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
      {/* Row 1: Date, Time, Type, Location */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Date</Label>
          <DateInput value={date} onChange={handleDateChange} className="h-8 text-sm" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Time</Label>
          <TimeSelect value={time} onChange={handleTimeChange} />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Type</Label>
          <select
            value={locationType}
            onChange={(e) => handleLocationTypeChange(e.target.value)}
            className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 py-1 text-sm"
          >
            <option value="">None</option>
            <option value="LOCATION">In-person</option>
            <option value="VOICE_CALL">Voice call</option>
            <option value="VIDEO_CALL">Video call</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">
            {locationType === "LOCATION" ? "Location" : locationType ? "Platform" : "Location / Platform"}
          </Label>
          <div className="flex gap-1">
            <Input
              value={locationValue}
              onChange={(e) => setLocationValue(e.target.value)}
              onBlur={handleLocationValueBlur}
              placeholder={
                locationType === "LOCATION" ? "Address..." :
                locationType === "VOICE_CALL" ? "Phone..." :
                locationType === "VIDEO_CALL" ? "Zoom, Meet..." : ""
              }
              className="h-8 text-sm flex-1"
            />
            {locationType === "LOCATION" && (
              <Button type="button" variant="outline" size="icon" className="h-8 w-8 shrink-0" onClick={fetchGeolocation} disabled={geoLoading}>
                {geoLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MapPin className="h-3.5 w-3.5" />}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Row 2: Projects autocomplete */}
      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">Projects</Label>
        {note.projects.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-1">
            {note.projects.map((p) => (
              <Badge key={p.projectId} variant="secondary" className="gap-1 pr-1 text-xs">
                {projectPath(p.project)}
                <button type="button" onClick={() => removeProject(p.projectId)} className="rounded-full p-0.5 hover:bg-muted-foreground/20">
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
        <div className="relative">
          <Input
            ref={projectInputRef}
            value={projectQuery}
            onChange={(e) => { setProjectQuery(e.target.value); setProjectDropdownOpen(true) }}
            onFocus={() => setProjectDropdownOpen(true)}
            onKeyDown={(e) => {
              // PRJ-09: Tab completes the group ("Empr" → "Empreendedorismo › ").
              if (e.key !== "Tab" || e.shiftKey) return
              const done = completeParent(projectQuery, allProjects)
              if (done) { e.preventDefault(); setProjectQuery(done); setProjectDropdownOpen(true) }
            }}
            placeholder="Search or create project… (Tab completes the group)"
            className="h-8 text-sm"
          />
          {projectDropdownOpen && (projectQuery || filteredProjects.length > 0) && (
            <div ref={projectDropdownRef} className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md max-h-40 overflow-auto">
              {filteredProjects.map((p) => (
                <button key={p.id} type="button" onClick={() => addProject(p.id)} className="flex w-full items-center px-3 py-1.5 text-sm hover:bg-accent text-left">
                  {p.name}
                </button>
              ))}
              {projectQuery.trim() && !queryMatchesExact && (
                <button type="button" onClick={createAndAddProject} disabled={creatingProject} className="flex w-full items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent text-left text-primary font-medium border-t">
                  {creatingProject ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Create &ldquo;{projectQuery.trim()}&rdquo;
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Row 3: People autocomplete */}
      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">People</Label>
        {note.people.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-1">
            {note.people.map((p) => (
              <Badge key={p.personId} variant="secondary" className="gap-1 pr-1 text-xs">
                {p.person.name}
                <button type="button" onClick={() => removePerson(p.personId)} className="rounded-full p-0.5 hover:bg-muted-foreground/20">
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
        <div className="relative">
          <Input
            ref={personInputRef}
            value={personQuery}
            onChange={(e) => {
              setPersonQuery(e.target.value)
              setPersonDropdownOpen(true)
              setPersonCandidates([])
              setPersonError(null)
            }}
            onFocus={() => setPersonDropdownOpen(true)}
            placeholder="Search or create person..."
            className="h-8 text-sm"
          />
          {personDropdownOpen && (personQuery || filteredPeople.length > 0) && (
            <div ref={personDropdownRef} className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md max-h-64 overflow-auto">
              {filteredPeople.map((p) => (
                <button key={p.id} type="button" onClick={() => addPerson(p.id)} className="flex w-full items-center px-3 py-1.5 text-sm hover:bg-accent text-left">
                  <PersonOptionLabel person={p} />
                </button>
              ))}
              {personQuery.trim() && !personQueryMatchesExact && (
                <button type="button" onClick={() => createAndAddPerson()} disabled={creatingPerson} className="flex w-full items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent text-left text-primary font-medium border-t">
                  {creatingPerson ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Create &ldquo;{personQuery.trim()}&rdquo;
                </button>
              )}
              {filteredPeople.length === 0 && !personQuery.trim() && (
                <div className="px-3 py-1.5 text-sm text-muted-foreground">
                  No people available
                </div>
              )}
            </div>
          )}
          {personError && <p className="mt-1 text-xs text-destructive">{personError}</p>}
          <PersonConflictBlock
            typed={conflictName}
            candidates={personCandidates}
            creating={creatingPerson}
            onPick={(c) => { addPerson(c.id); setPersonCandidates([]) }}
            onCreateAnyway={() => createAndAddPerson(true, conflictName)}
            onCancel={() => setPersonCandidates([])}
          />
        </div>
      </div>

      {/* Done editing button */}
      <div className="flex justify-end">
        <Button variant="outline" size="sm" className="h-7 text-xs gap-1" onClick={onDone}>
          <Check className="h-3.5 w-3.5" /> Done
        </Button>
      </div>
    </div>
  )
}

// ============================================================
// ANNOTATION ITEM (with edit/delete)
// ============================================================

function AnnotationItem({
  annotation,
  onUpdate,
  onDelete,
}: {
  annotation: { id: string; authorName: string; text: string; createdAt: string }
  onUpdate: (id: string, text: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [editText, setEditText] = useState(annotation.text)
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    if (!editText.trim()) return
    setSaving(true)
    await onUpdate(annotation.id, editText.trim())
    setSaving(false)
    setEditing(false)
  }

  const handleDelete = async () => {
    await onDelete(annotation.id)
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      handleSave()
    }
    if (e.key === "Escape") {
      setEditText(annotation.text)
      setEditing(false)
    }
  }

  const formatDateNumeric = (d: string) => {
    const dt = new Date(d)
    const day = String(dt.getDate()).padStart(2, "0")
    const month = String(dt.getMonth() + 1).padStart(2, "0")
    const hours = String(dt.getHours()).padStart(2, "0")
    const minutes = String(dt.getMinutes()).padStart(2, "0")
    return `${day}/${month} ${hours}:${minutes}`
  }

  if (editing) {
    return (
      <div className="flex gap-2 rounded-md border-l-2 border-primary/30 bg-muted/50 px-2.5 py-1.5">
        <textarea
          value={editText}
          onChange={(e) => setEditText(e.target.value)}
          onKeyDown={handleKeyDown}
          className="flex-1 rounded-md border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-ring resize-none"
          rows={2}
          autoFocus
        />
        <div className="flex flex-col gap-1">
          <Button type="button" size="icon" className="h-6 w-6" onClick={handleSave} disabled={saving || !editText.trim()}>
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
          </Button>
          <Button type="button" size="icon" variant="outline" className="h-6 w-6" onClick={() => { setEditText(annotation.text); setEditing(false) }}>
            <X className="h-3 w-3" />
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="group flex items-start gap-1.5 rounded-md border-l-2 border-primary/30 bg-muted/50 px-2.5 py-1.5">
      <p className="flex-1 text-sm leading-relaxed">
        <span className="text-xs text-muted-foreground font-mono mr-1.5">{formatDateNumeric(annotation.createdAt)}:</span>
        <span className="whitespace-pre-wrap">{annotation.text}</span>
      </p>
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-0.5">
        <button
          type="button"
          onClick={() => { setEditText(annotation.text); setEditing(true) }}
          className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          title="Edit"
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          type="button"
          onClick={handleDelete}
          className="rounded p-0.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          title="Delete"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>
    </div>
  )
}

// ============================================================
// DRAFT BANNER
// ============================================================

function DraftBanner({ onEditDetails, onFinalize }: { onEditDetails: () => void; onFinalize: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
      <Pencil className="h-3.5 w-3.5 shrink-0" />
      <span className="flex-1">Draft — this meeting hasn&apos;t started yet. Start when you&apos;re ready.</span>
      <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={onEditDetails}>
        Edit details
      </Button>
      <Button size="sm" className="h-7 text-xs gap-1" onClick={onFinalize}>
        <Play className="h-3.5 w-3.5" /> Start
      </Button>
    </div>
  )
}

// ============================================================
// FINALIZE DIALOG
// ============================================================

/** The user's local calendar day ("YYYY-MM-DD"), not the UTC one. */
function getNowDate() {
  return localDayString()
}

function getNowTime() {
  const d = new Date()
  const h = d.getHours()
  const m = Math.floor(d.getMinutes() / 15) * 15
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

function FinalizeDialog({
  open,
  note,
  allProjects,
  allPeople,
  onConfirm,
  onCancel,
}: {
  open: boolean
  note: {
    calendarEventId?: string | null
    date?: string | null
    time?: string | null
    locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
    locationValue: string | null
    projects: { projectId: string; project: { id: string; name: string } }[]
    people: { personId: string; person: { id: string; name: string; threeLetterCode: string } }[]
  }
  allProjects: { id: string; name: string }[]
  allPeople: { id: string; name: string; threeLetterCode: string }[]
  onConfirm: (data: Record<string, unknown>) => Promise<void>
  onCancel: () => void
}) {
  const [date, setDate] = useState("")
  const [time, setTime] = useState("")
  const [locationType, setLocationType] = useState("")
  const [locationValue, setLocationValue] = useState("")
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([])
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([])
  const [finalizing, setFinalizing] = useState(false)
  const [projectQuery, setProjectQuery] = useState("")
  const [projectDropdown, setProjectDropdown] = useState(false)
  const [personQuery, setPersonQuery] = useState("")
  const [personDropdown, setPersonDropdown] = useState(false)

  useEffect(() => {
    if (!open) return
    // A note made from a calendar event starts at the event's day and hour;
    // otherwise, now.
    const fromEvent = !!(note.calendarEventId && note.date)
    setDate(fromEvent ? note.date!.split("T")[0] : getNowDate())
    setTime(fromEvent ? (note.time || getNowTime()) : getNowTime())
    setLocationType(note.locationType || "")
    setLocationValue(note.locationValue || "")
    setSelectedProjectIds(note.projects.map((p) => p.projectId))
    setSelectedPersonIds(note.people.map((p) => p.personId))
    setProjectQuery("")
    setPersonQuery("")
  }, [open, note])

  const filteredProjects = allProjects.filter(
    (p) => !selectedProjectIds.includes(p.id) && normalizeSearch(p.name).includes(normalizeSearch(projectQuery))
  )
  const filteredPeople = rankPeople(allPeople.filter(
    (p) => !selectedPersonIds.includes(p.id) && normalizeSearch(p.name).includes(normalizeSearch(personQuery))
  ))

  const handleConfirm = async () => {
    setFinalizing(true)
    await onConfirm({
      isDraft: false,
      date: date || null,
      time: time || null,
      locationType: locationType || null,
      locationValue: locationValue || null,
      projectIds: selectedProjectIds,
      personIds: selectedPersonIds,
    })
    setFinalizing(false)
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onCancel()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Start this meeting</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Date + Time */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Date</Label>
              <DateInput value={date} onChange={setDate} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Time</Label>
              <TimeSelect value={time} onChange={setTime} />
            </div>
          </div>

          {/* Location type + value */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Type</Label>
              <select
                value={locationType}
                onChange={(e) => setLocationType(e.target.value)}
                className="flex h-8 w-full rounded-md border border-input bg-transparent px-2 py-1 text-sm"
              >
                <option value="">None</option>
                <option value="LOCATION">In-person</option>
                <option value="VOICE_CALL">Voice call</option>
                <option value="VIDEO_CALL">Video call</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">
                {locationType === "LOCATION" ? "Location" : locationType ? "Platform" : "Location / Platform"}
              </Label>
              <Input
                value={locationValue}
                onChange={(e) => setLocationValue(e.target.value)}
                placeholder={
                  locationType === "LOCATION" ? "Address..." :
                  locationType === "VOICE_CALL" ? "Phone..." :
                  locationType === "VIDEO_CALL" ? "Zoom, Meet..." : ""
                }
                className="h-8 text-sm"
              />
            </div>
          </div>

          {/* Projects autocomplete */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Projects</Label>
            {selectedProjectIds.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-1">
                {selectedProjectIds.map((id) => {
                  const p = allProjects.find((p) => p.id === id)
                  return p ? (
                    <Badge key={id} variant="secondary" className="gap-1 pr-1 text-xs">
                      {p.name}
                      <button
                        type="button"
                        onClick={() => setSelectedProjectIds((prev) => prev.filter((i) => i !== id))}
                        className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ) : null
                })}
              </div>
            )}
            <div className="relative">
              <Input
                value={projectQuery}
                onChange={(e) => { setProjectQuery(e.target.value); setProjectDropdown(true) }}
                onFocus={() => setProjectDropdown(true)}
                onBlur={() => setTimeout(() => setProjectDropdown(false), 150)}
                placeholder="Search projects..."
                className="h-8 text-sm"
              />
              {projectDropdown && filteredProjects.length > 0 && (
                <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md max-h-36 overflow-auto">
                  {filteredProjects.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={() => {
                        setSelectedProjectIds((prev) => [...prev, p.id])
                        setProjectQuery("")
                        setProjectDropdown(false)
                      }}
                      className="flex w-full items-center px-3 py-1.5 text-sm hover:bg-accent text-left"
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* People autocomplete */}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">People</Label>
            {selectedPersonIds.length > 0 && (
              <div className="flex flex-wrap gap-1 mb-1">
                {selectedPersonIds.map((id) => {
                  const p = allPeople.find((p) => p.id === id)
                  return p ? (
                    <Badge key={id} variant="secondary" className="gap-1 pr-1 text-xs">
                      {p.name}
                      <button
                        type="button"
                        onClick={() => setSelectedPersonIds((prev) => prev.filter((i) => i !== id))}
                        className="rounded-full p-0.5 hover:bg-muted-foreground/20"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ) : null
                })}
              </div>
            )}
            <div className="relative">
              <Input
                value={personQuery}
                onChange={(e) => { setPersonQuery(e.target.value); setPersonDropdown(true) }}
                onFocus={() => setPersonDropdown(true)}
                onBlur={() => setTimeout(() => setPersonDropdown(false), 150)}
                placeholder="Search people..."
                className="h-8 text-sm"
              />
              {personDropdown && filteredPeople.length > 0 && (
                <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md max-h-64 overflow-auto">
                  {filteredPeople.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={() => {
                        setSelectedPersonIds((prev) => [...prev, p.id])
                        setPersonQuery("")
                        setPersonDropdown(false)
                      }}
                      className="flex w-full items-center px-3 py-1.5 text-sm hover:bg-accent text-left"
                    >
                      <PersonOptionLabel person={p} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button onClick={handleConfirm} disabled={finalizing} className="gap-1.5">
            {finalizing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Start
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
