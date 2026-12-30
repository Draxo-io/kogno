"use client"

import { useEffect, useRef, useState } from "react"
import { toast } from "@/components/toaster"
import { parseMinutes } from "@/lib/focus-bank"
import { blockAction, fmtMinutes, liveSeconds, type FocusBlockView } from "./focus-api"

/**
 * FOC-05: corrects the time worked by hand ("40", "1h30", "1:15"). Replaces
 * the old +15/+30 buttons: one place to log time done without the timer or
 * to fix a timer left running. Used by the Focus grid, Focus today, the
 * block page and the floating pill.
 */
export function WorkedEditor({ minutes, onSave, onClose, label = "Time worked" }: {
  minutes: number
  onSave: (minutes: number) => Promise<unknown>
  onClose: () => void
  label?: string
}) {
  const [value, setValue] = useState(minutes ? String(minutes) : "")
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.select() }, [])
  const parsed = parseMinutes(value || "0")
  const save = async () => {
    if (parsed === null || parsed > 16 * 60) { toast({ message: "Write the minutes, like 40 or 1h30" }); return }
    setBusy(true)
    try {
      await onSave(parsed)
      onClose()
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't save the time" })
    } finally {
      setBusy(false)
    }
  }
  return (
    <form data-testid="worked-editor" className="flex items-center gap-1.5 text-[12.5px]"
      onSubmit={(e) => { e.preventDefault(); void save() }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose() } }}>
      <label className="sr-only" htmlFor="worked-minutes">{label}</label>
      <input ref={input} id="worked-minutes" inputMode="text" value={value} onChange={(e) => setValue(e.target.value)} placeholder="40 or 1h30"
        className="h-7 w-[76px] rounded-md border bg-background px-1.5 text-center tabular-nums" />
      <span className="whitespace-nowrap text-[11.5px] text-muted-foreground">{parsed !== null && value ? `= ${fmtMinutes(parsed)}` : "min"}</span>
      <button type="submit" disabled={busy} className="h-7 rounded-md bg-[var(--brand)] px-2 font-medium text-white disabled:opacity-50">Save</button>
      <button type="button" onClick={onClose} className="h-7 rounded-md px-1.5 text-muted-foreground hover:text-foreground">Cancel</button>
    </form>
  )
}

/** A running block the user hasn't confirmed for a while (FOC-05, forgotten timers). */
export const asksStillWorking = (b: Pick<FocusBlockView, "running" | "askAt">, now = Date.now()) => b.running && !!b.askAt && now >= new Date(b.askAt).getTime()

/**
 * "Still working?" — Yes keeps the timer going; No pauses it when the
 * question came up and asks for the real time worked. Left unanswered, the
 * server pauses it on its own half an hour later.
 */
export function StillWorking({ block, onChanged, compact = false }: { block: FocusBlockView; onChanged: (b: FocusBlockView) => void; compact?: boolean }) {
  // After "No": the paused block, held back from the parent until the time is fixed (or left as it is).
  const [paused, setPaused] = useState<FocusBlockView | null>(null)
  const latest = useRef<FocusBlockView | null>(null)
  const act = async (body: Record<string, unknown>, tell = true) => {
    try {
      const b = await blockAction(block.id, body, { quiet: !tell })
      if (tell) onChanged(b)
      return b
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't update the block" })
      return null
    }
  }
  if (paused) {
    return (
      <div data-testid="still-working" className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="font-medium">How long did you work?</span>
        <WorkedEditor minutes={Math.round(liveSeconds(paused) / 60)} onClose={() => onChanged(latest.current ?? paused)}
          onSave={async (m) => { latest.current = await blockAction(block.id, { action: "set_worked", minutes: m }) }} />
      </div>
    )
  }
  return (
    <div data-testid="still-working" className="flex flex-wrap items-center gap-2 text-[12.5px]">
      <span className="font-medium">{compact ? "Still working?" : `Still working on ${block.project.name}?`}</span>
      <button type="button" data-testid="still-working-yes" onClick={() => void act({ action: "alive" })} className="h-7 rounded-md bg-[var(--brand)] px-2.5 font-medium text-white">Yes</button>
      <button type="button" data-testid="still-working-no" onClick={async () => {
        const b = await act({ action: "pause", at: "ask" }, false)
        if (b) setPaused(b)
      }} className="h-7 rounded-md border bg-card px-2.5">No, I had stopped</button>
    </div>
  )
}
