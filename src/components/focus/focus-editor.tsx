"use client"

import { useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { toast } from "@/components/toaster"
import { useProjects } from "@/hooks/use-tasks"
import { ProjectSelect } from "./project-select"
import { cn } from "@/lib/utils"
import { loadProjectFocus, MODES, saveProjectFocus, UNITS, type FocusMode, type FocusUnit } from "./focus-api"

/**
 * FOC-04: a project's goal — how much time it gets (hours or minutes per
 * day … year, covering its sub-projects) and how often to review it. The days
 * are planned week by week in Focus. Used by the project page and the Goals
 * menu (two-screens rule, CLAUDE.md). `projectId` null lets the user pick the
 * project (Goals menu, "Set a goal").
 */
export function GoalEditor({ projectId: fixed, onClose }: { projectId: string | null; onClose: () => void }) {
  const projects = useProjects()
  const [projectId, setProjectId] = useState(fixed ?? "")
  const [hours, setHours] = useState("")
  const [scale, setScale] = useState<"h" | "min">("h")
  const [unit, setUnit] = useState<FocusUnit>("WEEK")
  const [review, setReview] = useState<"" | FocusUnit>("")
  const [mode, setMode] = useState<FocusMode>("HOURS")
  const [had, setHad] = useState(false)
  const busy = useRef(false)

  useEffect(() => {
    if (!projectId) return
    void loadProjectFocus(projectId).then((d) => {
      const s = d?.settings
      if (!s) return
      setHad(!!s.focusMinutes)
      // Whole or half hours read best in hours; anything else (20 min a day) in minutes.
      const m = s.focusMinutes ?? 0
      const inMin = m > 0 && (m < 60 || m % 30 !== 0)
      setScale(inMin ? "min" : "h")
      setHours(m ? String(inMin ? m : +(m / 60).toFixed(2)) : "")
      setUnit((s.focusUnit as FocusUnit) ?? "WEEK")
      setReview((s.reviewEvery as FocusUnit) ?? "")
      setMode(s.focusMode === "RESERVED" ? "RESERVED" : "HOURS")
    })
  }, [projectId])

  const amount = Number(hours.replace(",", "."))
  const minutes = Math.round(scale === "h" ? amount * 60 : amount)
  /** Switching the scale converts what's typed, so the target stays the same. */
  const changeScale = (next: "h" | "min") => {
    if (next === scale) return
    if (amount > 0) setHours(String(next === "min" ? Math.round(amount * 60) : +(amount / 60).toFixed(2)))
    setScale(next)
  }
  const save = async (clear = false) => {
    if (busy.current || !projectId) return
    if (!clear && !(minutes > 0)) { toast({ message: "Set how much time" }); return }
    busy.current = true
    try {
      await saveProjectFocus(projectId, clear
        ? { focusMinutes: null, focusUnit: null, reviewEvery: null, focusMode: null }
        : { focusMinutes: minutes, focusUnit: unit, reviewEvery: review || null, focusMode: mode })
      toast({ message: clear ? "Goal removed" : "Goal saved" })
      onClose()
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't save the goal" })
    } finally {
      busy.current = false
    }
  }
  const name = projects.find((p) => p.id === projectId)?.name

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-[460px]" data-testid="focus-editor">
        <DialogTitle className="text-[16px]">{fixed && name ? `Goal · ${name}` : "Goal for a project"}</DialogTitle>
        <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-x-3 gap-y-3 text-[13.5px]">
          {!fixed && (<>
            <label htmlFor="focus-project" className="text-[12.5px] text-muted-foreground">Project</label>
            {/* A parent can hold a focus for all its sub-projects together, or each
                sub-project its own: the parent is listed first, as "whole project". */}
            <ProjectSelect id="focus-project" projects={projects} value={projectId} onChange={setProjectId} placeholder="Pick a project…" />
          </>)}
          <label htmlFor="focus-hours" className="text-[12.5px] text-muted-foreground">How much</label>
          <span className="flex flex-wrap items-center gap-2">
            <input id="focus-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder={scale === "h" ? "1" : "30"} className="h-9 w-20 rounded-md border bg-background px-2 text-right" />
            <select id="focus-scale" aria-label="Hours or minutes" value={scale} onChange={(e) => changeScale(e.target.value as "h" | "min")} className="h-9 rounded-md border bg-background px-2">
              <option value="h">h</option>
              <option value="min">min</option>
            </select>
            <span className="text-muted-foreground">per</span>
            <select id="focus-unit" value={unit} onChange={(e) => setUnit(e.target.value as FocusUnit)} className="h-9 rounded-md border bg-background px-2">
              {UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
            </select>
          </span>
          <span id="focus-mode-label" className="self-start pt-2 text-[12.5px] text-muted-foreground">Kind</span>
          {/* FOC-05: the two kinds of goal. */}
          <div role="radiogroup" aria-labelledby="focus-mode-label" className="grid gap-1.5" data-testid="focus-mode">
            {MODES.map((m) => (
              <button key={m.value} type="button" role="radio" aria-checked={mode === m.value} data-testid={`focus-mode-${m.value.toLowerCase()}`} onClick={() => setMode(m.value)}
                className={cn("grid gap-0.5 rounded-lg border px-2.5 py-2 text-left", mode === m.value ? "border-[var(--brand)] bg-[var(--brand-tint)]" : "hover:bg-accent")}>
                <span className={cn("text-[13px] font-medium", mode === m.value && "text-[var(--brand)]")}>{m.label}</span>
                <span className="text-[11.5px] leading-snug text-muted-foreground">{m.hint}</span>
              </button>
            ))}
          </div>
          <label htmlFor="focus-review" className="text-[12.5px] text-muted-foreground">Review</label>
          <select id="focus-review" value={review} onChange={(e) => setReview(e.target.value as "" | FocusUnit)} className="h-9 w-fit rounded-md border bg-background px-2">
            <option value="">never</option>
            {UNITS.filter((u) => u.value !== "DAY").map((u) => <option key={u.value} value={u.value}>every {u.label}</option>)}
          </select>
        </div>
        {projects.find((p) => p.id === projectId)?.hasChildren && (
          <p className="text-[12px] text-muted-foreground">Whole project: the blocks work on the tasks of all its sub-projects. For time on just one of them, pick that sub-project instead.</p>
        )}
        <p className="text-[12px] text-muted-foreground">How the time spreads over the days is planned each week in Focus.</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {had ? <button type="button" onClick={() => save(true)} className="text-[12.5px] text-[var(--danger)] hover:underline">Remove goal</button> : <span />}
          <span className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-md border px-3 py-1.5 text-[13px]">Cancel</button>
            <button type="button" data-testid="focus-save" disabled={!projectId} onClick={() => save()} className="rounded-md bg-[var(--brand)] px-3 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">Save</button>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Old name, kept for the callers. */
export const FocusEditor = GoalEditor
