"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import {
  addDaysTo, boardDay, isFollowUp, isStarred, isOverdue, lateDays, localDayString,
  type DateMode, type ReviewAction, type ReviewDecision,
} from "@/lib/follow-ups"
import { applyReview } from "@/lib/task-api"
import { cn } from "@/lib/utils"
import type { TaskWithRelations } from "@/types/task"
import { Counters, QuickDatesPopover } from "./task-bits"

/**
 * TSK-11 — Review overdue (mockup B, mobile screen 4). Replaces "Move all to
 * today": each overdue task gets Done / Worked / Postpone (mine) or
 * Delivered / Snooze / + Follow-up (others'), "today" by default. No cancel
 * and no morning reminder (decided 2026-10-05). Every decision is journaled
 * with the TSK-10 kinds by POST /api/tasks/review.
 */

type Choice = { action: ReviewAction; date?: string }

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function dayLabel(day: string, today: string): string {
  if (day === today) return "today"
  if (day === addDaysTo(today, 1)) return "tomorrow"
  const d = new Date(`${day}T00:00:00Z`)
  return `${WEEKDAY[d.getUTCDay()]} ${d.getUTCDate()}`
}

function originLabel(day: string | null, today: string): string {
  if (!day) return "No date"
  const d = new Date(`${day}T00:00:00Z`)
  const name = d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" })
  return day === addDaysTo(today, -1) ? `From yesterday, ${name}` : `From ${name}`
}

/** The overdue tasks of the board, by the board's date mode (`isOverdue`). */
export function overdueTasks(tasks: TaskWithRelations[], today: string, mode: DateMode = "scheduledDate"): TaskWithRelations[] {
  // TRK-01: a track replans its own late steps every morning.
  return tasks.filter((t) => isOverdue(t, today, mode) && !t.trackId)
}

/** After a partial failure: keep only the choices that still need applying. */
export function remainingChoices<C>(choices: Map<string, C>, results: { id: string; ok: boolean }[]): Map<string, C> {
  const succeeded = new Set(results.filter((r) => r.ok).map((r) => r.id))
  return new Map([...choices].filter(([id]) => !succeeded.has(id)))
}

interface ReviewOverdueProps {
  open: boolean
  onClose: () => void
  tasks: TaskWithRelations[]
  /** After Apply: the caller refetches. */
  onApplied: (applied: number, failed: number) => void
  today?: string
  /** The board's date mode: which day the tasks are grouped by. */
  dateMode?: DateMode
}

export function ReviewOverdue({ open, onClose, tasks, onApplied, today = localDayString(), dateMode = "scheduledDate" }: ReviewOverdueProps) {
  const [choices, setChoices] = useState<Map<string, Choice>>(new Map())
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => { if (open) { setChoices(new Map()); setError(null) } }, [open])

  const mine = useMemo(() => tasks.filter((t) => !isFollowUp(t)), [tasks])
  const others = useMemo(() => tasks.filter(isFollowUp), [tasks])
  const groups = useMemo(() => {
    const byDay = new Map<string, TaskWithRelations[]>()
    for (const t of [...mine].sort((a, b) => (boardDay(b, dateMode) ?? "").localeCompare(boardDay(a, dateMode) ?? ""))) {
      const day = boardDay(t, dateMode) ?? ""
      byDay.set(day, [...(byDay.get(day) ?? []), t])
    }
    return [...byDay.entries()]
  }, [mine, dateMode])

  // Choices for tasks that left the list (applied, refetched) are not resent.
  const pending = useMemo(() => {
    const ids = new Set(tasks.map((t) => t.id))
    return new Map([...choices].filter(([id]) => ids.has(id)))
  }, [choices, tasks])

  const choose = (id: string, choice: Choice | null) =>
    setChoices((prev) => {
      const next = new Map(prev)
      if (choice) next.set(id, choice)
      else next.delete(id)
      return next
    })

  const remainingTo = (day: string) =>
    setChoices((prev) => {
      const next = new Map(prev)
      for (const t of tasks) if (!next.has(t.id)) next.set(t.id, { action: isFollowUp(t) ? "snooze" : "postpone", date: day })
      return next
    })

  const apply = async () => {
    if (savingRef.current || pending.size === 0) return
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const decisions: ReviewDecision[] = [...pending.entries()].map(([id, c]) => ({ id, action: c.action, ...(c.date && { date: c.date }) }))
      const { applied, results } = await applyReview(decisions)
      const failed = results.filter((r) => !r.ok).length
      // Only the failed decisions stay chosen: a second Apply resends just those.
      setChoices((prev) => remainingChoices(prev, results))
      onApplied(applied, failed)
      if (failed > 0) setError(`${failed} could not be applied. The others were saved.`)
      else onClose()
    } catch {
      setError("Couldn't apply the review. Check your connection and try again.")
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const total = tasks.length
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl" aria-describedby={undefined}>
        <div className="flex items-baseline justify-between gap-3">
          <DialogTitle className="text-[16px]">Review overdue · {total} {total === 1 ? "task" : "tasks"}</DialogTitle>
          <span className="text-[12px] text-[var(--ink-muted)]" data-testid="review-score">{pending.size} of {total} decided</span>
        </div>

        {total === 0 ? (
          <p className="py-6 text-center text-[13px] text-[var(--ink-muted)]">Nothing overdue. Nice.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <span className="text-[var(--ink-muted)]">The rest:</span>
              <button type="button" onClick={() => remainingTo(today)} className="rounded-lg border border-[var(--shell-line-strong)] bg-[var(--card-bg)] px-2.5 py-1 font-medium text-[var(--ink)] hover:bg-[var(--shell-hover)]">→ All to today</button>
              <button type="button" onClick={() => remainingTo(addDaysTo(today, 1))} className="rounded-lg border border-[var(--shell-line-strong)] bg-[var(--card-bg)] px-2.5 py-1 font-medium text-[var(--ink)] hover:bg-[var(--shell-hover)]">→ All to tomorrow</button>
            </div>

            {mine.length > 0 && (
              <section aria-label="Mine" className="space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-muted)]">Mine · {mine.length}</h4>
                {groups.map(([day, list]) => (
                  <div key={day} className="space-y-1.5">
                    <p className="pt-1 text-[12px] font-semibold text-[var(--ink-soft)]">{originLabel(day || null, today)}</p>
                    {list.map((t) => (
                      <ReviewRow key={t.id} task={t} today={today} choice={choices.get(t.id)} onChoose={(c) => choose(t.id, c)} />
                    ))}
                  </div>
                ))}
              </section>
            )}

            {others.length > 0 && (
              <section aria-label="Others" className="space-y-1.5">
                <h4 className="pt-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-muted)]">Others · {others.length}</h4>
                {others.map((t) => (
                  <ReviewRow key={t.id} task={t} today={today} choice={choices.get(t.id)} onChoose={(c) => choose(t.id, c)} />
                ))}
              </section>
            )}
          </>
        )}

        {error && <p role="alert" className="text-[12px] text-[var(--danger)]">{error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[11.5px] text-[var(--ink-muted)]">Worked / Postpone / Snooze: today by default. Everything goes to the journal.</span>
          <div className="flex gap-2">
            <button type="button" onClick={() => remainingTo(today)} className="rounded-lg border border-[var(--shell-line-strong)] bg-[var(--card-bg)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--ink)] md:hidden">Rest → today</button>
            <button type="button" onClick={apply} disabled={saving || pending.size === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand)] px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Apply
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ReviewRow({ task, today, choice, onChoose }: { task: TaskWithRelations; today: string; choice?: Choice; onChoose: (c: Choice | null) => void }) {
  const followUp = isFollowUp(task)
  const [datesFor, setDatesFor] = useState<null | ReviewAction>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const late = followUp ? lateDays(task, today) : 0
  const starred = !followUp && isStarred(task)

  const pickable = (action: ReviewAction, label: string, opts: { dated?: boolean; tone?: "worked" | "postponed" | "neutral"; danger?: boolean } = {}) => {
    const on = choice?.action === action
    const text = on && opts.dated ? `${label} → ${dayLabel(choice?.date ?? today, today)}` : label
    return (
      <span className="relative flex-1 md:flex-none">
        <button
          type="button"
          aria-pressed={on}
          onClick={(e) => {
            if (opts.dated && on) { setAnchor(e.currentTarget); setDatesFor(action); return }
            onChoose(on ? null : { action, ...(opts.dated && { date: today }) })
          }}
          className={cn(
            "w-full whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors md:py-1",
            on
              ? opts.danger ? "border-transparent bg-[var(--danger)] text-white" : "border-transparent bg-[var(--brand)] text-white"
              : opts.danger ? "border-[var(--shell-line-strong)] bg-[var(--card-bg)] text-[var(--ink-muted)] hover:bg-[var(--shell-hover)] hover:text-[var(--danger)]" : "border-[var(--shell-line-strong)] bg-[var(--card-bg)] text-[var(--ink)] hover:bg-[var(--shell-hover)]",
          )}
        >
          {text}{opts.dated && on ? " ▾" : ""}
        </button>
        {datesFor === action && (
          <QuickDatesPopover anchor={anchor} align="right" includeToday snooze={action === "snooze"} title={label} tone={opts.tone}
            onClose={() => setDatesFor(null)} onPick={(day) => onChoose({ action, date: day })} />
        )}
      </span>
    )
  }

  return (
    <div data-testid="review-row" className={cn(
      "flex flex-col gap-2 rounded-[10px] border border-[var(--shell-line)] px-3 py-2 md:flex-row md:items-center md:justify-between",
      followUp ? "bg-[var(--followup-bg)]" : "bg-[var(--card-bg)]",
    )}>
      <div className="min-w-0">
        {followUp && (
          <p className="text-[11px] text-[var(--ink-faint)]">⏳ {task.assignee?.name.split(/\s+/)[0] ?? "Someone"}{late > 0 ? ` · ${late}d late` : ""}</p>
        )}
        <p className={cn("text-[13px]", followUp ? "text-[var(--followup-ink)]" : "font-medium text-[var(--ink)]")}>
          {starred && <span className="mr-1 text-[var(--star)]" title="Important">★</span>}
          {task.title}
        </p>
        {!followUp && (task.projects.length > 0 || task.postponedCount || task.workedCount) ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {task.projects.map((p) => (
              <span key={p.projectId} className="rounded-[4px] bg-[var(--chip-bg)] px-1.5 py-[1px] text-[10.5px] text-[var(--ink-soft)]">{p.project.name}</span>
            ))}
            <Counters worked={task.workedCount} postponed={task.postponedCount} compact />
          </div>
        ) : null}
      </div>
      <div className="flex gap-1.5">
        {followUp ? (
          <>
            {pickable("delivered", "✓ Delivered")}
            {pickable("snooze", "💤 Snooze", { dated: true })}
            {pickable("follow_up_task", "+ Follow-up")}
            {pickable("cancel", "✕ Cancel", { danger: true })}
          </>
        ) : (
          <>
            {pickable("done", "✓ Done")}
            {pickable("worked", "↻ Worked", { dated: true, tone: "worked" })}
            {pickable("postpone", "→ Postpone", { dated: true, tone: "postponed" })}
            {pickable("cancel", "✕ Cancel", { danger: true })}
          </>
        )}
      </div>
    </div>
  )
}
