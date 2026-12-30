"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { BellOff, Loader2, Mic, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/toaster"
import { DictateButton, useDictationInsert } from "@/components/dictation/dictate-button"
import { cn } from "@/lib/utils"
import { focusScrollsIntoView, useKeyboardInset } from "@/hooks/use-keyboard-inset"
import { detectDeviceType } from "@/lib/push-eligibility"
import { defaultProjectIds, meetingNotePayload, quickStatusLabel, type MeetingSuggestion } from "@/lib/meeting-note-payload"

/**
 * The minimal screen a meeting notification opens (NOT-12): title, status,
 * the project and people as removable chips, one big field (the keyboard's
 * dictation works in it, X-02), "No note", "Save" and "Never for this series".
 *
 * When the meeting already has a note: the end of that note ("Last in the
 * note"), the field, "Open note" and "Add to note" — the text is added as a
 * comment, so protected and imported notes (Gemini minutes) are never edited.
 *
 * With `open=1` (a start notification's "Open note"): on a desktop it goes
 * straight to the meeting's full note; on a phone it stays here, during the
 * meeting ("Now · until 10:55").
 */

const JSON_HEADERS = { "Content-Type": "application/json" }

interface Chip { id: string; name: string }
export interface ExistingNotePreview { id: string; title: string; tail: string }

function isPhone(): boolean {
  if (typeof navigator === "undefined") return false
  return detectDeviceType(navigator.userAgent, navigator.maxTouchPoints ?? 0) === "MOBILE"
}

export function QuickMeetingNote() {
  const router = useRouter()
  const params = useSearchParams()
  const eventId = params.get("event") ?? ""
  const openFull = params.get("open") === "1"
  const [meeting, setMeeting] = useState<MeetingSuggestion | null>(null)
  const [existingNote, setExistingNote] = useState<ExistingNotePreview | null>(null)
  const [projects, setProjects] = useState<Chip[]>([])
  const [people, setPeople] = useState<Chip[]>([])
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState("")
  const textRef = useRef<HTMLTextAreaElement>(null)
  const dictate = useDictationInsert(textRef, text, setText)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  // MOB-02: iOS floats the keyboard over this screen; pad the bottom by what
  // it covers so the field and the Save button stay reachable.
  const keyboardInsetPx = useKeyboardInset()

  useEffect(() => {
    if (!eventId) {
      setError("No meeting given.")
      return
    }
    let cancelled = false
    ;(async () => {
      const res = await fetch(`/api/calendar/events/${encodeURIComponent(eventId)}`)
      if (!res.ok) {
        if (!cancelled) setError("This meeting isn't in your calendar any more.")
        return
      }
      const data = (await res.json()) as { meeting: MeetingSuggestion; existingNote?: ExistingNotePreview | null }
      const m = data.meeting
      if (cancelled) return
      if (openFull && !isPhone()) {
        if (m.existingNoteId) return router.replace(`/notes/${m.existingNoteId}`)
        const created = await fetch("/api/calendar/notes", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(meetingNotePayload(m)) })
        if (created.ok) return router.replace(`/notes/${(await created.json()).id}?new=1`)
      }
      const chosen = new Set(defaultProjectIds(m))
      setProjects(m.suggestedProjects.filter((p) => chosen.has(p.id)).map(({ id, name }) => ({ id, name })))
      setPeople(m.matchedPeople.map(({ id, name }) => ({ id, name })))
      setExistingNote(data.existingNote ?? null)
      setMeeting(m)
    })()
    return () => { cancelled = true }
  }, [eventId, openFull, router])

  const guard = async (run: () => Promise<void>) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await run()
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const save = () => guard(async () => {
    if (!meeting || !text.trim()) return
    const body = meetingNotePayload(meeting, text.trim(), { personIds: people.map((p) => p.id), projectIds: projects.map((p) => p.id) })
    const res = await fetch("/api/calendar/notes", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(body) })
    if (!res.ok) {
      toast({ message: "Couldn't save the note. Try again." })
      return
    }
    const { id } = await res.json()
    toast({ message: `Note saved in “${meeting.title}”`, actions: [{ label: "View", onClick: () => router.push(`/notes/${id}`) }] })
    router.replace("/notes")
  })

  const addToNote = () => guard(async () => {
    if (!existingNote || !text.trim()) return
    const res = await fetch(`/api/notes/${encodeURIComponent(existingNote.id)}/annotations`, {
      method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ text: text.trim() }),
    })
    if (!res.ok) {
      toast({ message: "Couldn't add to the note. Try again." })
      return
    }
    const noteId = existingNote.id
    toast({ message: `Added to “${existingNote.title}”`, actions: [{ label: "View", onClick: () => router.push(`/notes/${noteId}`) }] })
    router.replace("/notes")
  })

  const noNote = async () => {
    if (meeting) await fetch("/api/calendar/dismiss", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ eventId: meeting.eventId, title: meeting.title }) })
    router.replace("/notes")
  }

  const never = async () => {
    if (!meeting?.seriesId) return
    await fetch("/api/calendar/series", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ seriesId: meeting.seriesId, title: meeting.title, level: "NEVER" }) })
    toast({ message: `No more suggestions for “${meeting.title}”` })
    router.replace("/notes")
  }

  if (error) return <div className="p-12 text-center text-sm text-muted-foreground">{error}</div>
  if (!meeting) return <div className="flex justify-center p-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>

  const hasNote = !!meeting.existingNoteId
  // Suggestions not on the note (several possible projects, or a chip removed): tap to add back.
  const offProjects = meeting.suggestedProjects.filter((p) => !projects.some((c) => c.id === p.id))
  const offPeople = meeting.matchedPeople.filter((p) => !people.some((c) => c.id === p.id))
  const anyChip = projects.length + people.length + offProjects.length + offPeople.length > 0

  return (
    <div
      className="mx-auto flex min-h-full max-w-lg flex-col gap-4 p-4 md:p-8"
      style={keyboardInsetPx ? { paddingBottom: keyboardInsetPx + 16 } : undefined}
      data-keyboard={keyboardInsetPx ? "open" : undefined}
    >
      <div>
        <h1 className="text-xl font-semibold leading-tight">{meeting.title}</h1>
        <p className="mt-1 text-sm text-muted-foreground" data-testid="quick-status">
          {quickStatusLabel(meeting)}
          {hasNote && " · has a note"}
        </p>
      </div>

      {hasNote ? (
        existingNote ? (
          existingNote.tail ? (
            <div className="rounded-lg border border-dashed bg-muted/40 px-3 py-2 text-sm leading-snug text-muted-foreground">
              <span className="block font-medium text-foreground">Last in the note</span>
              {existingNote.tail}
            </div>
          ) : null
        ) : (
          <button type="button" onClick={() => router.push(`/notes/${meeting.existingNoteId}`)} className="text-left text-sm text-primary underline-offset-2 hover:underline">
            This meeting already has a note. Open it
          </button>
        )
      ) : anyChip ? (
        <div className="flex flex-wrap gap-1.5" data-testid="quick-chips">
          {projects.map((p) => (
            <RemovableChip key={p.id} name={p.name} tinted onRemove={() => setProjects((cs) => cs.filter((c) => c.id !== p.id))} />
          ))}
          {people.map((p) => (
            <RemovableChip key={p.id} name={p.name} onRemove={() => setPeople((cs) => cs.filter((c) => c.id !== p.id))} />
          ))}
          {offProjects.map((p) => (
            <AddChip key={p.id} name={p.name} onAdd={() => setProjects((cs) => [...cs, { id: p.id, name: p.name }])} />
          ))}
          {offPeople.map((p) => (
            <AddChip key={p.id} name={p.name} onAdd={() => setPeople((cs) => [...cs, { id: p.id, name: p.name }])} />
          ))}
        </div>
      ) : null}

      <textarea
        ref={textRef}
        autoFocus
        onFocus={focusScrollsIntoView}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        placeholder={hasNote ? "Add to the note… Type, or dictate" : "What was decided? Type, or dictate…"}
        className="w-full flex-1 resize-none rounded-lg border bg-background p-3 text-base outline-none focus:ring-2 focus:ring-ring"
      />
      <div className="-mt-2 flex items-center gap-2 text-xs text-muted-foreground">
        <DictateButton onText={dictate} size="md" label="Dictate" />
        <span className="flex items-center gap-1"><Mic className="h-3 w-3" /> Tap to dictate, or hold to talk.</span>
      </div>
      {hasNote ? (
        existingNote && (
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={() => router.push(`/notes/${existingNote.id}`)}>Open note</Button>
            <Button className="h-11 flex-1" disabled={saving || !text.trim()} onClick={addToNote}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Add to note"}
            </Button>
          </div>
        )
      ) : (
        <div className="flex gap-2">
          <Button variant="outline" className="h-11 flex-1" onClick={noNote}>No note</Button>
          <Button className="h-11 flex-1" disabled={saving || !text.trim()} onClick={save}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}
          </Button>
        </div>
      )}
      {meeting.seriesId && (
        <button type="button" onClick={never} className="flex min-h-8 items-center justify-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <BellOff className="h-3.5 w-3.5" /> Never for this series
        </button>
      )}
    </div>
  )
}

function RemovableChip({ name, tinted, onRemove }: { name: string; tinted?: boolean; onRemove: () => void }) {
  return (
    <span className={cn("inline-flex h-8 items-center rounded-md pl-2.5 text-sm", tinted ? "bg-primary/10 text-primary" : "bg-muted text-foreground/80")}>
      {name}
      <button type="button" aria-label={`Remove ${name}`} onClick={onRemove} className="flex h-8 w-8 items-center justify-center rounded-md opacity-70 hover:opacity-100">
        <X className="h-3.5 w-3.5" />
      </button>
    </span>
  )
}

function AddChip({ name, onAdd }: { name: string; onAdd: () => void }) {
  return (
    <button type="button" aria-label={`Add ${name}`} onClick={onAdd} className="inline-flex h-8 items-center gap-1 rounded-md border border-dashed px-2.5 text-sm text-muted-foreground hover:text-foreground">
      <Plus className="h-3.5 w-3.5" /> {name}
    </button>
  )
}
