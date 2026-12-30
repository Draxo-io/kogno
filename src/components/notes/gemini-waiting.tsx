"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { platformFromLink } from "@/lib/meeting-platform"

/** How long after the meeting Kogno keeps looking for Gemini's notes. */
export const GEMINI_WAIT_MS = 60 * 60_000
export const GEMINI_POLL_MS = 3 * 60_000

/** NOT-03: a Google Meet meeting that ended less than an hour ago and has no Gemini notes yet. */
export function waitingForGemini(
  note: { calendarEventId?: string | null; eventEndAt?: string | null; locationValue: string | null; locationLink?: string | null; meetingRecords?: unknown[] },
  now = Date.now(),
): boolean {
  if (!note.calendarEventId || !note.eventEndAt || (note.meetingRecords?.length ?? 0) > 0) return false
  const isMeet = note.locationValue === "Google Meet" || platformFromLink(note.locationLink) === "Google Meet"
  if (!isMeet) return false
  const end = new Date(note.eventEndAt).getTime()
  return now >= end && now - end < GEMINI_WAIT_MS
}

/**
 * "Waiting for Gemini notes…": during that hour the app runs the Meet import
 * every 3 minutes (only while the tab is visible) and the summary joins the
 * note on its own.
 */
export function GeminiWaiting({ note, onArrived }: { note: Parameters<typeof waitingForGemini>[0]; onArrived: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  const waiting = waitingForGemini(note, now)

  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(async () => {
      // A hidden tab doesn't poll Drive; the next visible tick catches up.
      if (document.visibilityState === "hidden") return
      setNow(Date.now())
      try {
        const res = await fetch("/api/meetings/sync", { method: "POST" })
        if (res.ok) {
          const r = await res.json()
          if (r.attached > 0 || r.created > 0) onArrived()
        }
      } catch {
        // Try again on the next tick.
      }
    }, GEMINI_POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, onArrived])

  if (!waiting) return null
  return (
    <div className="flex items-center gap-2 rounded-lg border border-indigo-200/70 bg-indigo-50/40 px-3 py-2 text-sm text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/20 dark:text-indigo-200" data-testid="gemini-waiting">
      <Loader2 className="h-3.5 w-3.5 animate-spin" />
      Waiting for Gemini notes… they join this note on their own.
    </div>
  )
}
