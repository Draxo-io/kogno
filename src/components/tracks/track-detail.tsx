"use client"

import Link from "next/link"
import { ArrowDown, ArrowLeft, ArrowUp, Check } from "lucide-react"
import { useState } from "react"
import { toast } from "@/components/toaster"
import { fmtMinutes } from "@/components/focus/focus-api"
import { announceTasksChanged } from "@/lib/tasks-changed"
import { forecastText, useTrack } from "./use-track"
import { TrackControls } from "./track-in-task"

/**
 * TRK-02: a track — progress, what is left and the forecast at the goal's
 * pace, every step in order (done, next, the rest), the open ones movable up
 * and down, each ticked done (or back) here, and pause/resume. No dates:
 * Focus decides when.
 * Keep in step with src/components/tracks/track-in-task.tsx (CLAUDE.md).
 */
export function TrackDetail({ trackId }: { trackId: string }) {
  const [version, setVersion] = useState(0)
  const [busy, setBusy] = useState(false)
  const data = useTrack(trackId, version)
  if (data === null) return <div className="p-6 text-[13px] text-[var(--ink-muted)]">Loading…</div>
  if (data === false) return <div className="p-6 text-[13px] text-[var(--ink-muted)]">This track doesn&rsquo;t exist or was archived.</div>
  const { track, progress, steps } = data
  const open = steps.filter((s) => s.status === "NOT_DONE")

  const move = async (taskId: string, by: -1 | 1) => {
    const ids = open.map((s) => s.taskId)
    const i = ids.indexOf(taskId)
    const j = i + by
    if (busy || i < 0 || j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    setBusy(true)
    try {
      const r = await fetch(`/api/tracks/${encodeURIComponent(trackId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reorder: ids }) })
      if (!r.ok) throw new Error()
      setVersion((v) => v + 1)
      announceTasksChanged()
    } catch {
      toast({ message: "Couldn't change the order. Try again." })
    } finally {
      setBusy(false)
    }
  }

  // A step ticked here is the task done (PATCH status); the server moves the
  // track on (syncTrackStatus). Undo puts it back.
  const setDone = async (taskId: string, title: string, done: boolean, undo = false) => {
    if (busy) return
    setBusy(true)
    try {
      const r = await fetch(`/api/tasks/${encodeURIComponent(taskId)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: done ? "DONE" : "NOT_DONE" }) })
      if (!r.ok) throw new Error()
      setVersion((v) => v + 1)
      announceTasksChanged()
      if (done && !undo) toast({ message: `Done · ${title}`, actions: [{ label: "Undo", onClick: () => { void setDone(taskId, title, false, true) } }] })
    } catch {
      toast({ message: "Couldn't update the step. Try again." })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto grid w-full max-w-[760px] gap-4 px-4 py-6" data-testid="track-detail">
      <Link href="/tracks" className="inline-flex w-fit items-center gap-1 text-[12.5px] text-[var(--ink-muted)] hover:text-[var(--ink)]"><ArrowLeft className="h-3.5 w-3.5" /> Tracks</Link>
      <section className="grid gap-2 rounded-[14px] border border-[var(--card-border)] bg-[var(--card-bg)] px-4 py-3.5">
        <span className="text-[12px] text-[var(--ink-muted)]">Track{track.project ? ` · ${track.project.name}` : ""}</span>
        <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[var(--ink)]">{track.name}</h1>
        {track.goal && <p className="text-[13px] text-[var(--ink-soft)]">{track.goal}</p>}
        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--chip-bg)]" aria-label={`${progress.percent}% done`}>
          <div className="h-full bg-[var(--brand)]" style={{ width: `${progress.percent}%` }} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-[var(--ink-muted)]">
          <span>{progress.done} of {progress.total} done ({progress.percent}%)</span>
          <span data-testid="track-forecast">{forecastText(data)}</span>
          {data.pace && data.pace.sharedBy > 1 && <span>{fmtMinutes(data.pace.perWeek)} a week, shared with {data.pace.sharedBy - 1} other track{data.pace.sharedBy > 2 ? "s" : ""}</span>}
          {progress.cancelled > 0 && <span>{progress.cancelled} cancelled</span>}
        </div>
        <TrackControls data={data} onChanged={() => setVersion((v) => v + 1)} showOpen={false} />
      </section>
      <ol className="overflow-hidden rounded-[14px] border border-[var(--card-border)] bg-[var(--card-bg)]">
        {steps.map((s) => {
          const done = s.status === "DONE"
          const next = data.nextStep?.taskId === s.taskId
          const k = open.findIndex((o) => o.taskId === s.taskId)
          return (
            <li key={s.taskId} data-testid="track-step" className={`grid grid-cols-[22px_22px_1fr_auto] items-center gap-2 border-b border-[var(--shell-line)] px-4 py-2 text-[13.5px] last:border-b-0 ${next ? "bg-[var(--brand-tint)]" : ""}`}>
              {(

                <button type="button" role="checkbox" aria-checked={done} aria-label={done ? `Mark "${s.title}" not done` : `Mark "${s.title}" done`}
                  data-testid="track-step-check" disabled={busy} onClick={() => setDone(s.taskId, s.title, !done)}
                  className={`flex h-[18px] w-[18px] items-center justify-center rounded-[5px] border-[1.5px] disabled:opacity-50 ${done ? "border-[var(--worked)] bg-[var(--worked)] text-white" : "border-[var(--ink-faint)] hover:border-[var(--brand)]"}`}>
                  {done && <Check className="h-3 w-3" strokeWidth={3} />}
                </button>
              )}
              <span className="tabular-nums text-[var(--ink-faint)]">{s.order}</span>
              <Link href={`/tasks?task=${s.taskId}`} className={`min-w-0 truncate hover:underline ${done ? "text-[var(--ink-muted)] line-through" : next ? "font-medium text-[var(--ink)]" : "text-[var(--ink-soft)]"}`}>{s.title}</Link>
              <span className="flex items-center gap-1.5 whitespace-nowrap text-[12.5px] tabular-nums text-[var(--ink-muted)]">
                {next && <span className="rounded bg-[var(--card-bg)] px-1.5 text-[11.5px] font-medium text-[var(--brand)]">Next</span>}
                {s.estimateMinutes ? <span className="text-[var(--ink-faint)]">{fmtMinutes(s.estimateMinutes)}</span> : null}
                {!done && (
                  <span className="ml-1 flex">
                    <button type="button" aria-label="Move up" disabled={busy || k <= 0} onClick={() => move(s.taskId, -1)} className="rounded p-0.5 text-[var(--ink-faint)] hover:text-[var(--ink)] disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label="Move down" disabled={busy || k >= open.length - 1} onClick={() => move(s.taskId, 1)} className="rounded p-0.5 text-[var(--ink-faint)] hover:text-[var(--ink)] disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                  </span>
                )}
              </span>
            </li>
          )
        })}
      </ol>
      <p className="text-[12px] text-[var(--ink-faint)]">Tick a step when it&rsquo;s done, in any order. Only the next step shows in Tasks and when you focus on the project. To add or remove steps, ask Claude.</p>
    </div>
  )
}
