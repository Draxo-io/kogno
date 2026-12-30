"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { forecastText, type TrackView } from "./use-track"
import { fmtMinutes } from "@/components/focus/focus-api"

type TrackSummary = Omit<TrackView, "steps">

async function load(status?: string): Promise<TrackSummary[]> {
  const r = await fetch(`/api/tracks${status ? `?status=${status}` : ""}`)
  return r.ok ? (await r.json()).tracks : []
}

/** TRK-02: every track, active and paused first, then the finished ones. Created and changed through Claude. */
export function TracksList() {
  const [open, setOpen] = useState<TrackSummary[] | null>(null)
  const [done, setDone] = useState<TrackSummary[]>([])
  useEffect(() => {
    void load().then(setOpen)
    void load("DONE").then(setDone)
  }, [])

  return (
    <div className="mx-auto grid w-full max-w-[760px] gap-4 px-4 py-6" data-testid="tracks-list">
      <header className="grid gap-1">
        <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Tracks</h1>
        <p className="text-[13px] text-[var(--ink-muted)]">Ordered steps. The next one shows up when you focus on the project.</p>
      </header>
      {open === null && <p className="text-[13px] text-[var(--ink-muted)]">Loading…</p>}
      {open?.length === 0 && (
        <div className="rounded-[14px] border border-dashed border-[var(--card-border)] px-4 py-5 text-[13px] text-[var(--ink-muted)]">
          No tracks yet. Ask Claude, for example: &ldquo;Create a track PostHog lesson, 6 steps of 30 minutes, in Carreira&rdquo;.
        </div>
      )}
      {open?.map((t) => <TrackRow key={t.track.id} t={t} />)}
      {done.length > 0 && (
        <details className="grid gap-2">
          <summary className="cursor-pointer text-[12.5px] font-semibold text-[var(--ink-muted)]">Done ({done.length})</summary>
          <div className="mt-2 grid gap-2">{done.map((t) => <TrackRow key={t.track.id} t={t} />)}</div>
        </details>
      )}
    </div>
  )
}

function TrackRow({ t }: { t: TrackSummary }) {
  const paused = t.track.status === "PAUSED"
  return (
    <Link href={`/tracks/${t.track.id}`} className={`grid gap-1.5 rounded-[14px] border border-[var(--card-border)] bg-[var(--card-bg)] px-4 py-3 hover:border-[var(--card-border-hover)] ${paused ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[14.5px] font-semibold text-[var(--ink)]">{t.track.name}</span>
        <span className="text-[12px] text-[var(--ink-muted)]">{t.track.project?.name ?? ""}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--chip-bg)]"><div className="h-full bg-[var(--brand)]" style={{ width: `${t.progress.percent}%` }} /></div>
      <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[12.5px] text-[var(--ink-muted)]">
        <span>{t.progress.done} of {t.progress.total} done</span>
        {t.nextStep && <span>Next: <span className="text-[var(--ink)]">{t.nextStep.title}</span>{t.nextStep.estimateMinutes ? ` · ${fmtMinutes(t.nextStep.estimateMinutes)}` : ""}</span>}
        <span className={paused ? "font-semibold text-[var(--warning)]" : ""}>{forecastText(t)}</span>
      </div>
    </Link>
  )
}
