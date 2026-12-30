"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "@/components/toaster"
import { localDayString } from "@/lib/follow-ups"
import { announceTasksChanged } from "@/lib/tasks-changed"
import { forecastText, type TrackView } from "./use-track"

/**
 * TRK-02, inside the task dialog: where this step sits (the one before, this
 * one, the next), progress and the forecast, plus pause or resume. Steps have
 * no dates; reordering is on the track page, adding or removing with Claude.
 * Keep in step with src/components/tracks/track-detail.tsx (CLAUDE.md).
 */
export function TrackInTask({ trackId, taskId }: { trackId: string; taskId: string }) {
  const [data, setData] = useState<TrackView | null>(null)
  const load = useCallback(() => {
    fetch(`/api/tracks/${encodeURIComponent(trackId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: TrackView | null) => setData(d))
      .catch(() => {})
  }, [trackId])
  useEffect(() => { load() }, [load])

  if (!data) return null
  const { track, progress, steps } = data
  const i = steps.findIndex((s) => s.taskId === taskId)
  const around = i < 0 ? [] : steps.slice(Math.max(0, i - 1), i + 2)
  const paused = track.status === "PAUSED"

  return (
    <section data-testid="task-track" className="mx-4 mb-3 grid gap-2 rounded-[11px] border border-[var(--brand)]/25 bg-[var(--brand-tint)] px-3 py-2.5">
      <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--brand)]">
        Track · {track.name}{i >= 0 ? ` · step ${steps[i].order} of ${progress.total}` : ""}{paused ? " · paused" : ""}
      </span>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--card-bg)]"><div className="h-full bg-[var(--brand)]" style={{ width: `${progress.percent}%` }} /></div>
      <ul className="grid gap-0.5 text-[12.5px]">
        {around.map((s) => (
          <li key={s.taskId} className={`flex justify-between gap-2 ${s.taskId === taskId ? "font-semibold text-[var(--ink)]" : s.status === "DONE" ? "text-[var(--ink-muted)] line-through" : "text-[var(--ink-soft)]"}`}>
            <span className="min-w-0 truncate">{s.order} · {s.title}</span>
            {s.status === "DONE" && <span className="shrink-0 text-[var(--worked)]">✓</span>}
          </li>
        ))}
      </ul>
      <TrackControls data={data} onChanged={load} />
      <p className="text-[11px] text-[var(--ink-faint)]">Reorder on the track page; adding or removing steps stays with Claude.</p>
    </section>
  )
}

/** The quick changes on a track: pause/resume. Used by the task dialog and the Tracks page. */
export function TrackControls({ data, onChanged, showOpen = true }: { data: TrackView; onChanged: () => void; showOpen?: boolean }) {
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const { track } = data
  const trackId = track.id
  const paused = track.status === "PAUSED"
  const load = onChanged

  const change = async (body: Record<string, unknown>, message: string) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      const res = await fetch(`/api/tracks/${encodeURIComponent(trackId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, today: localDayString() }),
      })
      if (!res.ok) throw new Error()
      toast({ message })
      load()
      announceTasksChanged()
    } catch {
      toast({ message: "Couldn't change the track. Try again." })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <>
      {showOpen && <div className="text-[12px] text-[var(--ink-muted)]">{forecastText(data)}</div>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" disabled={busy} data-testid="task-track-pause"
          onClick={() => change({ status: paused ? "ACTIVE" : "PAUSED" }, paused ? "Track resumed: its next step is back in Tasks" : "Track paused: its next step leaves Tasks")}
          className="rounded-md border border-[var(--shell-line)] bg-[var(--card-bg)] px-2.5 py-1 text-[12px] text-[var(--ink-soft)] hover:text-[var(--ink)]">
          {paused ? "Resume track" : "Pause track"}
        </button>
        {showOpen && <a href={`/tracks/${track.id}`} className="text-[12.5px] text-[var(--brand)] hover:underline">Open track →</a>}
      </div>
    </>
  )
}
