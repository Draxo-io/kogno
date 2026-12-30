"use client"

import { useEffect, useState } from "react"
import type { TrackStep } from "@/server/services/tracks"
import { fmtMinutes } from "@/components/focus/focus-api"

export interface TrackView {
  track: {
    id: string; name: string; shortName: string | null; goal: string | null; status: "ACTIVE" | "PAUSED" | "DONE"
    project: { id: string; name: string } | null; pausedAt: string | null
  }
  progress: { done: number; cancelled: number; total: number; percent: number }
  nextStep: { order: number; taskId: string; title: string; estimateMinutes: number | null } | null
  minutesLeft: number
  pace: { goalProject: { id: string; name: string }; perWeek: number; sharedBy: number } | null
  forecastEnd: string | null
  steps: TrackStep[]
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** "early February", "mid March", "late April": a forecast is a rough guess, not a date. */
export function roughDay(day: string) {
  const d = Number(day.slice(8, 10))
  return `${d <= 10 ? "early" : d <= 20 ? "mid" : "late"} ${MONTHS[Number(day.slice(5, 7)) - 1]}`
}

/** TRK-02: "8 h 45 left · at Carreira's pace, early February", or why there is no forecast. */
export function forecastText(t: Omit<TrackView, "steps">): string {
  if (!t.nextStep) return "All steps done"
  const left = `${fmtMinutes(t.minutesLeft)} left`
  if (t.track.status === "PAUSED") return `${left} · paused`
  if (!t.pace || !t.forecastEnd) return `${left} · no goal for ${t.track.project?.name ?? "its project"}, so no forecast`
  return `${left} · at ${t.pace.goalProject.name}'s pace, ${roughDay(t.forecastEnd)}`
}

/** GET /api/tracks/<id>; `null` while loading, `false` when it can't be read. Bump `version` to reload. */
export function useTrack(trackId: string | null | undefined, version = 0) {
  const [data, setData] = useState<TrackView | null | false>(null)
  useEffect(() => {
    if (!trackId) return
    let alive = true
    fetch(`/api/tracks/${encodeURIComponent(trackId)}`)
      .then((r) => (r.ok ? r.json() : false))
      .then((d) => { if (alive) setData(d) })
      .catch(() => { if (alive) setData(false) })
    return () => { alive = false }
  }, [trackId, version])
  return data
}
