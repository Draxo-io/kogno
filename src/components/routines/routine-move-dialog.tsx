"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { nextOccurrence } from "@/lib/routine-rules"
import { repeatLabel } from "./routines-list"

export type RoutineMode = "skip" | "shift"

interface RoutineRow {
  id: string
  title: string
  repeatType: string
  repeatInterval: number | null
  repeatDays: number[] | null
  repeatMonthBy: string | null
  repeatFrom?: string
  startDate: string
  endDate: string | null
}

export interface RoutineMoveCheck {
  routine: RoutineRow
  next: string
}

const D = (v: string) => new Date(`${v.slice(0, 10)}T00:00:00Z`)
const fmt = (d: string) =>
  D(d).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

/**
 * RTN-02: does moving this routine task to `to` reach its next occurrence?
 * Then the user chooses "Skip the next one" or "Shift the routine". Null
 * when there is nothing to ask (an earlier day, or an "after I finish" routine).
 */
export async function checkRoutineMove(
  task: { routineId?: string | null; dueDate?: string | null; scheduledDate?: string | null; status?: string },
  to: string,
): Promise<RoutineMoveCheck | null> {
  if (!task.routineId || task.status === "DONE") return null
  const occurrence = (task.dueDate ?? task.scheduledDate)?.slice(0, 10)
  if (!occurrence || to <= (task.scheduledDate ?? "").slice(0, 10)) return null
  const routine: RoutineRow | null = await fetch(`/api/routines/${encodeURIComponent(task.routineId)}`)
    .then((r) => (r.ok ? r.json() : null)).catch(() => null)
  if (!routine || routine.repeatFrom === "COMPLETION") return null
  const next = nextOccurrence({
    repeatType: routine.repeatType, repeatInterval: routine.repeatInterval ?? 1, repeatDays: routine.repeatDays ?? [],
    repeatMonthBy: routine.repeatMonthBy, startDate: D(routine.startDate), endDate: routine.endDate ? D(routine.endDate) : null,
  }, D(occurrence))
  if (!next) return null
  const nextDay = next.toISOString().slice(0, 10)
  return to >= nextDay ? { routine, next: nextDay } : null
}

/**
 * RTN-02: a routine task moved to its next occurrence's day or later.
 * "Skip the next one" (default): this task covers it. "Shift the routine":
 * the routine restarts from the new day.
 * Keep in step with the Repeats editor (routine-in-task.tsx) and the Routines page (CLAUDE.md).
 */
export function RoutineMoveDialog({ title, to, check, onConfirm, onCancel }: {
  title: string
  to: string
  check: RoutineMoveCheck
  onConfirm: (mode: RoutineMode) => void
  onCancel: () => void
}) {
  const [mode, setMode] = useState<RoutineMode>("skip")
  const r = check.routine
  const severalDays = r.repeatType === "WEEKLY" && (r.repeatDays?.length ?? 0) > 1
  const rule = repeatLabel(r.repeatType, r.repeatDays ?? [], r.repeatInterval ?? 1, r.repeatMonthBy, r.startDate.slice(0, 10))
  const shifted = repeatLabel(r.repeatType, [D(to).getUTCDay()], r.repeatInterval ?? 1, r.repeatMonthBy, to)
  const options: [RoutineMode, string, string, boolean][] = [
    ["skip", "Skip the next one", `This task counts for ${fmt(check.next)} too. The routine stays ${rule.toLowerCase()}.`, false],
    ["shift", "Shift the routine", severalDays
      ? "Not possible: this routine repeats on several weekdays."
      : `From now on: ${shifted.toLowerCase()}.`, severalDays],
  ]
  return (
    <Dialog open onOpenChange={(v) => !v && onCancel()}>
      <DialogContent className="max-w-[440px]" data-testid="routine-move-dialog">
        <div className="grid gap-1">
          <span className="text-[12px] text-[var(--ink-muted)]">Routine · {rule}</span>
          <DialogTitle className="text-[15px] leading-snug">Move &ldquo;{title}&rdquo; to {fmt(to)}?</DialogTitle>
          <span className="text-[12.5px] text-[var(--ink-muted)]">The next one is due on {fmt(check.next)}.</span>
        </div>
        <div className="grid gap-2" role="radiogroup">
          {options.map(([value, label, hint, disabled]) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} disabled={disabled} data-testid={`routine-move-${value}`} onClick={() => setMode(value)}
              className={`rounded-[10px] border px-3 py-2 text-left disabled:cursor-not-allowed disabled:opacity-60 ${mode === value ? "border-[var(--brand)] bg-[var(--brand-tint)]" : "border-[var(--shell-line)]"}`}>
              <span className="block text-[13.5px] font-semibold text-[var(--ink)]">{label}</span>
              <span className="block text-[12px] text-[var(--ink-muted)]">{hint}</span>
            </button>
          ))}
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button size="sm" data-testid="routine-move-confirm" onClick={() => onConfirm(mode)}>Move</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
