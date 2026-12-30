"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Pause, Play, Square } from "lucide-react"
import { toast } from "@/components/toaster"
import { blockAction, FOCUS_CHANGED, fmtClock, liveSeconds, loadActiveBlock, type ActiveBlock } from "./focus-api"
import { asksStillWorking, StillWorking } from "./worked-editor"

const POLL_MS = 60_000
const TICK_MS = 15_000

/**
 * The floating focus pill (option B, 11/12/2026): while a block runs, or is
 * paused today, it floats at the top of every page with the time in whole
 * minutes, Pause/Resume and End. Hidden on the block's own page, which has
 * its own timer. No alarm when the planned time is up: it shows a ✓. A run
 * left unconfirmed for long asks "Still working?" (FOC-05, forgotten timers).
 */
export function ActiveFocusPill() {
  const params = useSearchParams()
  const [block, setBlock] = useState<ActiveBlock | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBlock(await loadActiveBlock())
    setNow(Date.now())
  }, [])

  useEffect(() => {
    void load()
    const onVisible = () => { if (document.visibilityState === "visible") void load() }
    const poll = setInterval(() => { if (document.visibilityState !== "hidden") void load() }, POLL_MS)
    window.addEventListener(FOCUS_CHANGED, load)
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      clearInterval(poll)
      window.removeEventListener(FOCUS_CHANGED, load)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [load])

  useEffect(() => {
    if (!block?.running) return
    const t = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(t)
  }, [block?.running])

  if (!block || params.get("block") === block.id) return null

  const minutes = Math.floor(liveSeconds(block, now) / 60)
  const target = block.targetMinutes
  const reached = minutes >= target
  const reserved = block.mode === "RESERVED"
  if (asksStillWorking(block, now)) {
    return (
      <div className="pointer-events-none sticky top-0 z-30 flex items-start justify-center px-3 pt-3">
        <div data-testid="focus-pill" role="alert" className="pointer-events-auto flex max-w-full items-center gap-2.5 rounded-2xl border border-amber-500/50 bg-[var(--card-bg)] px-4 py-2 shadow-[0_6px_24px_rgb(0_0_0/0.10)]">
          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
          <StillWorking block={block} onChanged={() => void load()} />
          <span className="hidden text-[12px] tabular-nums text-muted-foreground sm:inline">{fmtClock(minutes * 60)} on the timer</span>
        </div>
      </div>
    )
  }
  const act = async (action: "pause" | "start" | "end") => {
    setBusy(true)
    try {
      const b = await blockAction(block.id, { action })
      if (action === "end") toast({ message: `Block ended: ${Math.round(liveSeconds(b) / 60)} min${b.noteId ? ", saved as a note" : ""}` })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't update the block" })
    } finally {
      setBusy(false)
      void load()
    }
  }

  return (
    <div className="pointer-events-none sticky top-0 z-30 flex items-start justify-center px-3 pt-3">
      <div
        data-testid="focus-pill"
        role="status"
        aria-label={`Focus on ${block.project.name}: ${fmtClock(minutes * 60)} of ${target} min${block.running ? "" : ", paused"}`}
        className={`pointer-events-auto flex h-10 max-w-full items-center gap-2.5 rounded-full border bg-[var(--card-bg)] pl-4 pr-1.5 text-[13px] shadow-[0_6px_24px_rgb(0_0_0/0.10)] ${block.running ? "border-[var(--brand)]/25" : "border-amber-500/40"}`}
      >
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${block.running ? "animate-pulse bg-[var(--brand)]" : "bg-amber-500"}`} />
        <Link href={block.href} className="min-w-0 truncate font-semibold hover:underline" title={block.currentTask ? `→ ${block.currentTask.title}` : "Open the focus block"}>
          {block.project.name}
        </Link>
        {block.currentTask && <span className="hidden max-w-[200px] truncate text-muted-foreground lg:inline">→ {block.currentTask.title}</span>}
        <span className={`shrink-0 font-semibold tabular-nums ${block.running ? "text-[var(--brand)]" : "text-amber-600 dark:text-amber-400"}`}>{fmtClock(minutes * 60)}</span>
        <span className="-ml-1 hidden shrink-0 text-[12px] text-muted-foreground sm:inline">
          of {target}{reached ? " ✓" : ""}{block.running ? "" : " · paused"}
        </span>
        {block.running
          ? <button type="button" data-testid="focus-pill-pause" disabled={busy} onClick={() => act("pause")} aria-label="Pause" className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-muted-foreground hover:bg-[var(--brand-tint)] hover:text-[var(--ink)] disabled:opacity-50"><Pause className="h-3 w-3" /><span className="hidden sm:inline">Pause</span></button>
          : <button type="button" data-testid="focus-pill-resume" disabled={busy} onClick={() => act("start")} aria-label="Resume" className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-[12.5px] text-muted-foreground hover:bg-[var(--brand-tint)] hover:text-[var(--ink)] disabled:opacity-50"><Play className="h-3 w-3" /><span className="hidden sm:inline">Resume</span></button>}
        <button type="button" data-testid="focus-pill-end" disabled={busy} onClick={() => act("end")} aria-label={reserved ? "Done for today" : "End block"} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-[var(--brand)] px-3 text-[12.5px] font-medium text-white hover:opacity-90 disabled:opacity-50"><Square className="h-3 w-3" /><span className="hidden sm:inline">{reserved ? "Done for today" : "End"}</span></button>
      </div>
    </div>
  )
}
