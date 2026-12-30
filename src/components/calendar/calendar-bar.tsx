"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarClock, Loader2, MoreHorizontal, Plus, Repeat, X, BellOff, Settings2, Lightbulb } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { startGoogleConsent } from "@/app/actions/google-consent"
import { toast } from "@/components/toaster"
import { defaultProjectIds, meetingNotePayload, meetingStatusLabel } from "@/lib/meeting-note-payload"
import { MEETINGS_TAB_EVENT, nextMeetingLine } from "@/lib/meeting-labels"
import { useOpenMeeting } from "@/hooks/use-open-meeting"
import { cn } from "@/lib/utils"
import type { BarItem, BarNext } from "@/server/services/calendar-suggestions"

/**
 * NOT-10 — "Now on your calendar": on every page while an event is running
 * or ended less than 2 h ago. "+ Note" writes a note right in the bar (Enter
 * saves, linked to the event); "Not now" hides that occurrence (server-side);
 * "…" on recurring events sets the series rule (NOT-11/14). Refreshes every
 * 5 minutes while the tab is visible, and when the window gets focus again
 * (at most once a minute).
 *
 * NOT-22 (C): from 60 min before the next meeting, "In 30 min: <title> ·
 * 10:00–10:45 · Bruno, Cecília" with "+ Prepare agenda" (or "Open agenda"),
 * under the same settings and series rules. On phones, Notes → Meetings shows
 * it as a card at the top of its list instead.
 */

const REFRESH_MS = 5 * 60_000
/** A focus refresh only when the last load is at least this old. */
const FOCUS_REFRESH_MIN_MS = 60_000
const JSON_HEADERS = { "Content-Type": "application/json" }

export function CalendarBar() {
  const router = useRouter()
  const [items, setItems] = useState<BarItem[]>([])
  const [next, setNext] = useState<BarNext | null>(null)
  const [hiddenNext, setHiddenNext] = useState<string | null>(null)
  const [meetingsTabOpen, setMeetingsTabOpen] = useState(false)
  const [needsCalendar, setNeedsCalendar] = useState(false)
  const [hideConnect, setHideConnect] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const connectingRef = useRef(false)

  const lastLoadAt = useRef(0)
  const load = useCallback(async () => {
    lastLoadAt.current = Date.now()
    try {
      const res = await fetch("/api/calendar/now")
      if (!res.ok) return
      const data = await res.json()
      setNeedsCalendar(data.error === "scope_missing")
      setItems(data.items ?? [])
      setNext(data.next ?? null)
    } catch {
      // Offline or calendar unreachable — stay quiet rather than alarm.
    }
  }, [])

  useEffect(() => {
    load()
    // A hidden tab skips the tick; focusing it again refreshes.
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") load() }, REFRESH_MS)
    const onFocus = () => { if (Date.now() - lastLoadAt.current >= FOCUS_REFRESH_MIN_MS) load() }
    const onChanged = () => load()
    const onMeetingsTab = (e: Event) => setMeetingsTabOpen(!!(e as CustomEvent<{ open?: boolean }>).detail?.open)
    window.addEventListener("focus", onFocus)
    window.addEventListener("kogno:calendar-changed", onChanged)
    window.addEventListener(MEETINGS_TAB_EVENT, onMeetingsTab)
    return () => {
      clearInterval(timer)
      window.removeEventListener("focus", onFocus)
      window.removeEventListener("kogno:calendar-changed", onChanged)
      window.removeEventListener(MEETINGS_TAB_EVENT, onMeetingsTab)
    }
  }, [load])

  const remove = (eventId: string) => setItems((prev) => prev.filter((m) => m.eventId !== eventId))

  const connectCalendar = async () => {
    if (connectingRef.current) return
    connectingRef.current = true
    setConnecting(true)
    const result = await startGoogleConsent("calendar", window.location.pathname + window.location.search)
    if ("url" in result) {
      window.location.assign(result.url)
      return
    }
    connectingRef.current = false
    setConnecting(false)
  }

  if (needsCalendar && !hideConnect) {
    return (
      <div className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 md:px-6">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarClock className="h-4 w-4 shrink-0" />
          <span className="flex-1">Connect Google Calendar so Kogno can suggest a note during and after your meetings.</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={connecting} onClick={connectCalendar}>
            {connecting ? <Loader2 className="h-3 w-3 animate-spin" /> : "Connect"}
          </Button>
          <button onClick={() => setHideConnect(true)} className="rounded p-1 hover:bg-amber-100 dark:hover:bg-amber-900/40" aria-label="Close">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    )
  }

  const shownNext = next && next.eventId !== hiddenNext && !items.some((m) => m.eventId === next.eventId) ? next : null
  if (items.length === 0 && !shownNext) return null

  return (
    <div
      className={cn("border-b border-indigo-200 bg-indigo-50/70 dark:border-indigo-900 dark:bg-indigo-950/30", items.length === 0 && meetingsTabOpen && "hidden md:block")}
      data-testid="calendar-bar"
    >
      {shownNext && (
        // Phones on Notes → Meetings: the list's own card replaces it.
        <div className={cn(meetingsTabOpen && "hidden md:block")}>
          <NextRow item={shownNext} onClose={() => setHiddenNext(shownNext.eventId)} />
        </div>
      )}
      {items.slice(0, 3).map((m) => (
        <BarRow
          key={m.eventId}
          item={m}
          onDone={() => remove(m.eventId)}
          onReload={load}
          onOpenFull={async () => {
            const res = await fetch("/api/calendar/notes", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(meetingNotePayload(m)) })
            if (!res.ok) return
            const { id } = await res.json()
            remove(m.eventId)
            router.push(`/notes/${id}?new=1`)
          }}
          onView={(id) => router.push(`/notes/${id}`)}
          onManage={() => router.push("/settings/notifications")}
        />
      ))}
    </div>
  )
}

function BarRow({
  item: m,
  onDone,
  onReload,
  onOpenFull,
  onView,
  onManage,
}: {
  item: BarItem
  onDone: () => void
  onReload: () => void
  onOpenFull: () => Promise<void>
  onView: (id: string) => void
  onManage: () => void
}) {
  const [writing, setWriting] = useState(false)
  const [text, setText] = useState("")
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [opening, setOpening] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (writing) inputRef.current?.focus()
  }, [writing])

  const save = async () => {
    const value = text.trim()
    if (!value || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const res = await fetch("/api/calendar/notes", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(meetingNotePayload(m, value)) })
      if (!res.ok) {
        toast({ message: "Couldn't save the note. Try again." })
        return
      }
      const { id, alreadyExisted } = await res.json()
      onDone()
      toast({
        message: `Note saved in “${m.title}”`,
        actions: [
          { label: "View", onClick: () => onView(id) },
          ...(!alreadyExisted
            ? [{ label: "Undo", onClick: async () => { await fetch(`/api/notes/${id}`, { method: "DELETE" }); onReload() } }]
            : []),
        ],
      })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const notNow = async () => {
    onDone()
    await fetch("/api/calendar/dismiss", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ eventId: m.eventId, title: m.title }) })
    toast({
      message: `Hidden “${m.title}” for now`,
      actions: [{ label: "Undo", onClick: async () => { await fetch(`/api/calendar/dismiss?eventId=${encodeURIComponent(m.eventId)}`, { method: "DELETE" }); onReload() } }],
    })
  }

  const setLevel = async (level: "NEVER" | "BAR_ONLY" | null, message?: string) => {
    if (!m.seriesId) return
    if (level === "NEVER") onDone()
    await fetch("/api/calendar/series", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ seriesId: m.seriesId, title: m.title, level }) })
    if (message) {
      toast({
        message,
        actions: [{ label: "Undo", onClick: async () => {
          await fetch("/api/calendar/series", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ seriesId: m.seriesId, title: m.title, level: null }) })
          onReload()
        } }],
      })
    }
    onReload()
  }

  const keep = async () => {
    await fetch("/api/calendar/series", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ seriesId: m.seriesId, action: "keep" }) })
    onReload()
  }

  const people = m.matchedPeople.map((p) => p.name.split(/\s+/)[0]).join(", ")

  return (
    <div className="px-4 py-2.5 text-sm md:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium text-indigo-950 dark:text-indigo-100">{m.title}</span>
          <span className="text-xs text-indigo-700/80 dark:text-indigo-300/80">
            {meetingStatusLabel(m)}
            {people && ` · ${people}`}
            {defaultProjectIds(m).length > 0 && ` · ${m.suggestedProjects.filter((p) => defaultProjectIds(m).includes(p.id)).map((p) => p.name).join(", ")}`}
          </span>
          {m.recurring && (
            <span className="inline-flex items-center gap-0.5 text-xs text-indigo-700/70 dark:text-indigo-300/70" title="Recurring event">
              <Repeat className="h-3 w-3" /> repeats
            </span>
          )}
        </div>
        {!writing && (
          <>
            <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => setWriting(true)}>
              <Plus className="h-3 w-3" /> Note
            </Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs text-indigo-800 dark:text-indigo-200" onClick={notNow}>
              Not now
            </Button>
          </>
        )}
        {m.recurring && (
          <DropdownMenu>
            <DropdownMenuTrigger className="inline-flex h-7 w-7 items-center justify-center rounded-md text-indigo-700/70 outline-none hover:bg-indigo-100 dark:text-indigo-300/70 dark:hover:bg-indigo-900/40" aria-label="More">
              <MoreHorizontal className="h-4 w-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem className="gap-2" onClick={() => setLevel("NEVER", `We stopped suggesting notes for “${m.title}”`)}>
                <BellOff className="h-3.5 w-3.5" /> Never suggest for “{m.title}”
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-2" onClick={() => setLevel("BAR_ONLY", `“${m.title}”: bar only, no notifications`)}>
                <CalendarClock className="h-3.5 w-3.5" /> Bar only (no notifications)
              </DropdownMenuItem>
              <DropdownMenuItem className="gap-2" onClick={notNow}>
                <X className="h-3.5 w-3.5" /> Ignore just this time
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="gap-2" onClick={onManage}>
                <Settings2 className="h-3.5 w-3.5" /> Manage…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {m.suggestSilence && !writing && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <Lightbulb className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1">You ignored “{m.title}” {m.ignoreCount} times in a row. Stop being notified for this series?</span>
          <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={keep}>Keep notifying</button>
          <button type="button" className="font-medium underline-offset-2 hover:underline" onClick={() => setLevel("BAR_ONLY", `“${m.title}”: bar only, no notifications`)}>Bar only</button>
          <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => setLevel("NEVER", `We stopped suggesting notes for “${m.title}”`)}>Silence series</button>
        </div>
      )}

      {writing && (
        <div className="mt-2 rounded-md border border-indigo-200 bg-background p-2 dark:border-indigo-900">
          <textarea
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                save()
              }
              if (e.key === "Escape") setWriting(false)
            }}
            rows={2}
            placeholder={`A note about “${m.title}”…`}
            className="w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="flex-1 text-[11px] text-muted-foreground">Enter saves · Shift+Enter new line · Esc closes</span>
            <button
              type="button"
              disabled={opening}
              onClick={async () => { setOpening(true); try { await onOpenFull() } finally { setOpening(false) } }}
              className="text-xs text-indigo-700 underline-offset-2 hover:underline dark:text-indigo-300"
            >
              {opening ? "Opening…" : "Open as full note"}
            </button>
            <Button size="sm" className="h-7 text-xs" disabled={saving || !text.trim()} onClick={save}>
              {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : "Save"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** NOT-22 (C): the next meeting, from 60 min before it starts. */
function NextRow({ item: m, onClose }: { item: BarNext; onClose: () => void }) {
  const { open, openingId } = useOpenMeeting()
  const label = !m.existingNoteId ? "Prepare agenda" : m.existingNoteIsDraft ? "Open agenda" : "Open note"
  return (
    <div className="px-4 py-2.5 text-sm md:px-6" data-testid="calendar-bar-next">
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
        <button
          type="button"
          onClick={() => open(m.eventId, m.existingNoteId)}
          className="min-w-0 flex-1 truncate text-left font-medium text-indigo-950 hover:underline dark:text-indigo-100"
        >
          {nextMeetingLine(m)}
        </button>
        <Button size="sm" className="h-7 gap-1 text-xs" disabled={openingId === m.eventId} onClick={() => open(m.eventId, m.existingNoteId)}>
          {openingId === m.eventId ? <Loader2 className="h-3 w-3 animate-spin" /> : !m.existingNoteId && <Plus className="h-3 w-3" />} {label}
        </Button>
        <button type="button" onClick={onClose} className="rounded p-1 text-indigo-700/70 hover:bg-indigo-100 dark:text-indigo-300/70 dark:hover:bg-indigo-900/40" aria-label="Hide">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
