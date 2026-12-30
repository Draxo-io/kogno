"use client"

import { useCallback, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "@/components/toaster"

/**
 * NOT-22: the click on a meeting (Notes → Meetings, the bar's "In 30 min"):
 * opens its note when one exists, otherwise asks the server to create the
 * agenda pre-filled from the event and opens it in the editor. One request
 * at a time (the ref blocks a double click before React re-renders).
 */
export function useOpenMeeting() {
  const router = useRouter()
  const [openingId, setOpeningId] = useState<string | null>(null)
  const busy = useRef(false)

  const open = useCallback(async (eventId: string, noteId?: string | null) => {
    if (noteId) {
      router.push(`/notes/${noteId}`)
      return
    }
    if (busy.current) return
    busy.current = true
    setOpeningId(eventId)
    try {
      const res = await fetch("/api/calendar/agenda", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId }),
      })
      if (!res.ok) {
        toast({ message: "Couldn't open the agenda. Try again." })
        return
      }
      const { id, created } = (await res.json()) as { id: string; created: boolean }
      window.dispatchEvent(new Event("kogno:calendar-changed"))
      router.push(created ? `/notes/${id}?new=1` : `/notes/${id}`)
    } catch {
      toast({ message: "Couldn't open the agenda. Check your connection." })
    } finally {
      busy.current = false
      setOpeningId(null)
    }
  }, [router])

  return { open, openingId }
}
