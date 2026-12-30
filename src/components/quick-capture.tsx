"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { Plus, Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "./ui/dialog"
import { cn } from "@/lib/utils"
import { parseQuickTask } from "@/lib/quick-task-parser"
import { localDayString } from "@/lib/follow-ups"
import { ParsePreview, quickTaskPayload } from "./tasks/quick-task-strip"
import { DictateButton, useDictationInsert } from "./dictation/dictate-button"
import { focusScrollsIntoView, useKeyboardInset } from "@/hooks/use-keyboard-inset"

export type CaptureMode = "task" | "followup" | "note"

export const CAPTURE_MODES: { value: CaptureMode; label: string; placeholder: string }[] = [
  { value: "task", label: "Task", placeholder: "What do you need to do?" },
  { value: "followup", label: "Follow-up", placeholder: "@Name what they'll deliver, e.g. @Ana send the contract friday" },
  { value: "note", label: "Note", placeholder: "Note title" },
]

/** Fired after the + sheet creates a task, so an open Kanban refetches. */
export const TASKS_CHANGED_EVENT = "kogno:tasks-changed"

/** Opens the sheet from elsewhere (Today's "+ Task"), on any screen size: detail { mode? }. */
export const OPEN_QUICK_CAPTURE_EVENT = "kogno:open-quick-capture"
export function openQuickCapture(mode: CaptureMode = "task") {
  window.dispatchEvent(new CustomEvent(OPEN_QUICK_CAPTURE_EVENT, { detail: { mode } }))
}

/** Pages with their own + (Today's FAB offers Task · Minutes · Agenda). */
const OWN_FAB_PATHS = ["/today"]

function todayLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

/**
 * MOB-01 quick capture: the floating + (phones only, above the bottom nav)
 * opens a bottom sheet with Task | Follow-up | Note and a single text field.
 */
export function QuickCapture() {
  const router = useRouter()
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState<CaptureMode>("task")

  useEffect(() => {
    const onOpen = (e: Event) => {
      const next = (e as CustomEvent<{ mode?: CaptureMode }>).detail?.mode
      if (next) setMode(next)
      setOpen(true)
    }
    window.addEventListener(OPEN_QUICK_CAPTURE_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_QUICK_CAPTURE_EVENT, onOpen)
  }, [])
  const [text, setText] = useState("")
  const [error, setError] = useState<string | null>(null)

  // Single-flight guard (CLAUDE.md, note-form-dialog.tsx): the ref blocks a
  // second submit dispatched before React re-renders with `saving`.
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  const reset = () => { setText(""); setError(null) }
  const textRef = useRef<HTMLTextAreaElement>(null)
  const dictate = useDictationInsert(textRef, text, setText)

  // Projects and people for #project / @person (TSK-05), loaded when the sheet first opens.
  const [lookups, setLookups] = useState<{ projects: { id: string; name: string }[]; people: { id: string; name: string }[] } | null>(null)
  useEffect(() => {
    if (!open || lookups) return
    Promise.all([
      fetch("/api/projects").then((r) => (r.ok ? r.json() : [])).catch(() => []),
      fetch("/api/people").then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ]).then(([projects, people]: [{ id: string; name: string; parentId?: string | null; children?: unknown[] }[], { id: string; name: string }[]]) => {
      const names = new Map(projects.map((p) => [p.id, p.name]))
      setLookups({
        projects: projects.filter((p) => !(p.children?.length)).map((p) => ({ id: p.id, name: p.parentId && names.get(p.parentId) ? `${names.get(p.parentId)} › ${p.name}` : p.name })),
        people: people.map((p) => ({ id: p.id, name: p.name })),
      })
    })
  }, [open, lookups])

  const today = localDayString()
  const parsed = useMemo(() => {
    if (mode === "note") return null
    // In Follow-up mode the text says who first: "@Ana send the contract".
    const raw = mode === "followup" && text.trim() && !text.trim().startsWith("@") ? `@${text.trim()}` : text
    return parseQuickTask(raw, { today, projects: lookups?.projects ?? [], people: lookups?.people ?? [] })
  }, [mode, text, today, lookups])

  const submit = async () => {
    const title = text.trim()
    if (!title || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      if (mode === "note") {
        const res = await fetch("/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, date: todayLocal(), isDraft: false }),
        })
        if (!res.ok) throw new Error(`notes ${res.status}`)
        const note = await res.json()
        reset()
        setOpen(false)
        router.push(`/notes/${note.id}?new=1`)
        return
      }
      // A text starting with @person is a follow-up for that person (spec
      // 2.1b); in Follow-up mode the person is required.
      if (mode === "followup" && !parsed?.assignee) {
        setError("Start with @name to say who delivers it.")
        return
      }
      const payload = parsed && parsed.title ? quickTaskPayload(parsed, today) : { title }
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      if (!res.ok) throw new Error(`tasks ${res.status}`)
      window.dispatchEvent(new Event(TASKS_CHANGED_EVENT))
      reset()
      setOpen(false)
    } catch {
      setError("Couldn't save. Check your connection and try again.")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const current = CAPTURE_MODES.find((m) => m.value === mode)!

  const ownFab = OWN_FAB_PATHS.includes(pathname ?? "")
  // MOB-02: the + must not float over a composer lifted above the keyboard.
  const keyboardOpen = useKeyboardInset() > 0

  return (
    <>
      {!ownFab && !keyboardOpen && <button
        type="button"
        aria-label="Quick capture"
        onClick={() => setOpen(true)}
        className="fixed right-4 z-50 flex h-[50px] w-[50px] items-center justify-center rounded-full bg-[var(--brand)] text-white shadow-[var(--brand-fab-shadow)] transition-transform active:scale-95 md:hidden"
        style={{ bottom: "calc(72px + env(safe-area-inset-bottom))" }}
      >
        <Plus className="h-6 w-6" />
      </button>}

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) setError(null) }}>
        <DialogContent showCloseButton={false} className="gap-3" aria-describedby={undefined}>
          <DialogTitle className="sr-only">Quick capture</DialogTitle>
          <form
            onSubmit={(e) => { e.preventDefault(); submit() }}
            className="flex flex-col gap-3"
          >
            <div role="radiogroup" aria-label="What to capture" className="flex rounded-[9px] bg-[var(--chip-solid)] p-[3px] text-[12px]">
              {CAPTURE_MODES.map((m) => {
                const active = m.value === mode
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMode(m.value)}
                    className={cn(
                      "flex-1 rounded-[7px] py-1.5 text-center transition-colors",
                      active ? "bg-[var(--card-bg)] font-semibold text-[var(--ink)] shadow-sm" : "text-[var(--ink-muted)]",
                    )}
                  >
                    {m.value === "followup" ? "⏳ " : ""}{m.label}
                  </button>
                )
              })}
            </div>

            <textarea
              ref={textRef}
              aria-label={current.label}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit() }
              }}
              placeholder={current.placeholder}
              rows={3}
              autoFocus
              onFocus={focusScrollsIntoView}
              className="min-h-[60px] w-full resize-none rounded-[10px] border border-[var(--shell-line-strong)] bg-[var(--card-bg)] p-2.5 text-[16px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus:border-[var(--brand)]"
            />

            {parsed && text.trim() && <ParsePreview parsed={parsed} today={today} />}

            {error && <p role="alert" className="text-[12px] text-[var(--danger)]">{error}</p>}

            <div className="flex items-center justify-between gap-3">
              <p className="text-[11px] text-[var(--ink-muted)]">
                {mode === "note" ? "Opens the note to keep writing." : "Start with @person for a follow-up · tap the mic to dictate, or hold to talk."}
              </p>
              <DictateButton onText={dictate} size="md" className="ml-auto" />
              <button
                type="submit"
                disabled={saving || !text.trim()}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--brand)] px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
