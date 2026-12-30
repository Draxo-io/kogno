"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Milestone as MilestoneIcon, X } from "lucide-react"
import { toast } from "@/components/toaster"
import { MilestoneQuickAdd } from "@/components/milestones/milestone-quick-add"

/**
 * "Save as milestone?" (TML-02): after a note is saved, a small,
 * non-blocking card when it looks like a life milestone (prescription,
 * lease, contract, appointment, move). The line is editable; nothing is saved
 * until the user clicks. "Not now" hides it for this note (this browser).
 * Opening a note asks nothing: only a save (a new `version`) does.
 */

interface Suggestion { reason: string; text: string; source: "heuristic" | "ai" }

const REASON_LABEL: Record<string, string> = {
  prescription: "This looks like a prescription.",
  lease: "This looks like a lease.",
  contract: "This looks like a new job.",
  appointment: "This looks like a medical appointment.",
  move: "This looks like a move.",
}

const dismissKey = (noteId: string) => `kogno:milestone-suggestion-dismissed:${noteId}`

function isDismissed(noteId: string): boolean {
  try {
    return localStorage.getItem(dismissKey(noteId)) === "1"
  } catch {
    return false
  }
}

export function MilestoneSuggestion({ noteId, version, disabled }: { noteId: string; version: string | null | undefined; disabled?: boolean }) {
  const [suggestion, setSuggestion] = useState<{ noteId: string; s: Suggestion | null } | null>(null)
  const [hidden, setHidden] = useState(false)
  const router = useRouter()

  // Only after a save: the version the note opened with is not a save.
  const openedWith = useRef<{ noteId: string; version: string | null | undefined } | null>(null)

  useEffect(() => {
    if (!openedWith.current || openedWith.current.noteId !== noteId) {
      openedWith.current = { noteId, version }
      return
    }
    if (version === openedWith.current.version) return
    if (disabled || isDismissed(noteId)) return
    let cancelled = false
    // After the save settles: the note's version changes on every save.
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/notes/${encodeURIComponent(noteId)}/milestone-suggestion`)
        if (!res.ok) return
        const data = (await res.json()) as { suggestion: Suggestion | null }
        if (!cancelled) setSuggestion({ noteId, s: data.suggestion })
      } catch {
        // A suggestion is optional: say nothing.
      }
    }, 1500)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [noteId, version, disabled])

  const current = !disabled && suggestion?.noteId === noteId ? suggestion.s : null
  if (!current || hidden) return null

  const dismiss = () => {
    setHidden(true)
    try { localStorage.setItem(dismissKey(noteId), "1") } catch { /* per-viewer convenience */ }
  }

  return (
    <section aria-label="Save as milestone?" className="rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-3 shadow-[var(--card-shadow)]" data-testid="milestone-suggestion">
      <div className="mb-2 flex items-start gap-2">
        <MilestoneIcon className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand)]" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-[var(--ink)]">Save as milestone?</p>
          <p className="text-[11px] text-[var(--ink-muted)]">{REASON_LABEL[current.reason] ?? "This looks like a life milestone."} Edit the line if needed.</p>
        </div>
        <button type="button" onClick={dismiss} aria-label="Not now" className="rounded p-0.5 text-[var(--ink-faint)] hover:text-[var(--ink-soft)]">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <MilestoneQuickAdd
        key={current.text}
        compact
        initialText={current.text}
        evidence={{ type: "NOTE", ref: noteId }}
        onSaved={(msg) => {
          setHidden(true)
          toast({ message: msg, actions: [{ label: "View", onClick: () => router.push("/milestones") }] })
        }}
      />
    </section>
  )
}
