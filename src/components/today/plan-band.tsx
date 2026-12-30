"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { CalendarDays, Check, ChevronDown, ChevronUp } from "lucide-react"
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core"
import { toast } from "@/components/toaster"
import { overdueTasks } from "@/components/tasks/review-overdue"
import { QuickDatesPopover } from "@/components/tasks/task-bits"
import { addDaysTo, boardDay, dayOf, isFollowUp, lateDays } from "@/lib/follow-ups"
import { applyReview } from "@/lib/task-api"
import { cn } from "@/lib/utils"
import type { TaskWithRelations } from "@/types/task"

/**
 * TDY-01 (option A on a
 * computer, B on a phone): replan the overdue tasks on Today, next to what the
 * coming days already hold, instead of going to Tasks first. Shown while
 * something is overdue; then one green line, which opens the board on demand.
 *
 * A move is a review decision (POST /api/tasks/review): a postponement for my
 * task, a snooze for a follow-up, so the journal reads as in Review overdue.
 * A day's card moves too (scheduledDate, as a Kanban drag), except routine and
 * track steps, which have their own rules: those open the task.
 */

/** Today and the next 5 days. */
export const PLAN_DAYS = 6
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

export function planDayLabel(day: string, today: string): string {
  if (day === today) return "Today"
  if (day === addDaysTo(today, 1)) return "Tomorrow"
  return `${WEEKDAY[weekday(day)]} ${Number(day.slice(8, 10))}`
}

/** The shortcuts on an overdue task: today, tomorrow and, when tomorrow is the weekend, Monday. */
export function planShortcuts(today: string): { day: string; label: string }[] {
  const out = [{ day: today, label: "Today" }, { day: addDaysTo(today, 1), label: "Tomorrow" }]
  const w = weekday(addDaysTo(today, 1))
  if (w === 6 || w === 0) out.push({ day: addDaysTo(today, w === 6 ? 3 : 2), label: "Mon" })
  return out
}

/** The open tasks of each of the plan's days (overdue ones are in their own column). */
export function planColumns(tasks: TaskWithRelations[], today: string): { day: string; tasks: TaskWithRelations[] }[] {
  const days = Array.from({ length: PLAN_DAYS }, (_, i) => addDaysTo(today, i))
  return days.map((day) => ({
    day,
    tasks: tasks.filter((t) => t.status === "NOT_DONE" && boardDay(t) === day),
  }))
}

interface PlanBandProps {
  tasks: TaskWithRelations[]
  today: string
  onOpen: (task: TaskWithRelations) => void
  /** After a move: the caller refetches. */
  onMoved: () => void
}

export function PlanBand({ tasks, today, onOpen, onMoved }: PlanBandProps) {
  const overdue = useMemo(() => overdueTasks(tasks, today).filter((t) => t.status === "NOT_DONE"), [tasks, today])
  const columns = useMemo(() => planColumns(tasks, today), [tasks, today])
  const [expanded, setExpanded] = useState(false)
  const [moving, setMoving] = useState<Set<string>>(new Set())

  const move = async (task: TaskWithRelations, day: string) => {
    if (moving.has(task.id) || boardDay(task) === day) return
    const late = overdue.some((t) => t.id === task.id)
    // A day's task (not overdue) moves like on the Kanban; past its deadline
    // it needs the task's own dialog (which asks about the deadline).
    const due = dayOf(task.dueDate)
    if (!late && due && !isFollowUp(task) && due < day) {
      toast({ message: "That's past its deadline. Open the task to move it." })
      return
    }
    setMoving((s) => new Set(s).add(task.id))
    try {
      if (late) {
        const { results } = await applyReview([{ id: task.id, action: isFollowUp(task) ? "snooze" : "postpone", date: day }])
        if (results.some((r) => !r.ok)) throw new Error()
      } else {
        const r = await fetch(`/api/tasks/${encodeURIComponent(task.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scheduledDate: day }) })
        if (!r.ok) throw new Error()
      }
      toast({ message: `${task.title} → ${planDayLabel(day, today)}` })
      onMoved()
    } catch {
      toast({ message: "Couldn't move the task. Try again." })
    } finally {
      setMoving((s) => { const n = new Set(s); n.delete(task.id); return n })
    }
  }

  if (!overdue.length && !expanded) {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--worked)]/10 px-3 py-2 text-[13px] font-medium text-[var(--worked)]" data-testid="plan-clear">
        <span className="inline-flex items-center gap-1.5"><Check className="h-4 w-4" /> Nothing overdue</span>
        <button type="button" onClick={() => setExpanded(true)} className="min-h-8 text-[12.5px] text-primary hover:underline">Plan the week →</button>
      </div>
    )
  }

  return (
    <section className="mb-4 rounded-xl border bg-card p-3 md:p-4" data-testid="plan-band">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Plan{overdue.length ? ` · ${overdue.length} overdue` : ""}
        </h2>
        <span className="flex items-center gap-3">
          <span className="hidden text-[12px] text-muted-foreground md:inline">Drag to a day, or use the shortcuts</span>
          {!overdue.length && (
            <button type="button" onClick={() => setExpanded(false)} className="inline-flex min-h-8 items-center gap-1 text-[12.5px] text-primary hover:underline">Close <ChevronUp className="h-3.5 w-3.5" /></button>
          )}
          <Link href="/tasks" className="inline-flex min-h-8 items-center text-[12.5px] font-medium text-primary hover:underline">All tasks →</Link>
        </span>
      </div>
      <div className="hidden md:block"><PlanBoard overdue={overdue} columns={columns} today={today} onMove={move} onOpen={onOpen} moving={moving} /></div>
      <div className="md:hidden"><PlanList overdue={overdue} columns={columns} today={today} onMove={move} onOpen={onOpen} moving={moving} /></div>
    </section>
  )
}

interface PlanViewProps {
  overdue: TaskWithRelations[]
  columns: { day: string; tasks: TaskWithRelations[] }[]
  today: string
  onMove: (task: TaskWithRelations, day: string) => void
  onOpen: (task: TaskWithRelations) => void
  moving: Set<string>
}

/** Computer: Overdue + 6 day columns, titles visible (option A). */
function PlanBoard({ overdue, columns, today, onMove, onOpen, moving }: PlanViewProps) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))
  const [active, setActive] = useState<TaskWithRelations | null>(null)
  const end = (e: DragEndEvent) => {
    setActive(null)
    const task = e.active.data.current?.task as TaskWithRelations | undefined
    const day = e.over ? String(e.over.id).replace(/^plan-day:/, "") : null
    if (task && day && /^\d{4}-\d{2}-\d{2}$/.test(day)) onMove(task, day)
  }
  return (
    <DndContext sensors={sensors} onDragStart={(e) => setActive((e.active.data.current?.task as TaskWithRelations) ?? null)} onDragEnd={end} onDragCancel={() => setActive(null)}>
      <div className={cn("grid gap-2 overflow-x-auto pb-1", overdue.length ? "grid-cols-[minmax(190px,1.3fr)_repeat(6,minmax(118px,1fr))]" : "grid-cols-[repeat(6,minmax(118px,1fr))]")} data-testid="plan-board">
        {overdue.length > 0 && (
          <div className="grid content-start gap-1.5 rounded-lg bg-[var(--danger)]/10 p-2" data-testid="plan-overdue">
            <div className="flex items-baseline justify-between text-[12px] font-semibold text-[var(--danger)]"><span>Overdue</span><span className="font-medium">{overdue.length}</span></div>
            {overdue.map((t) => <OverdueCard key={t.id} task={t} today={today} onMove={onMove} onOpen={onOpen} busy={moving.has(t.id)} />)}
          </div>
        )}
        {columns.map((c) => <DayColumn key={c.day} day={c.day} today={today} tasks={c.tasks} onOpen={onOpen} moving={moving} />)}
      </div>
      <DragOverlay>{active && <div className="rounded-md border bg-card px-2 py-1.5 text-[12.5px] shadow-lg">{active.title}</div>}</DragOverlay>
    </DndContext>
  )
}

function DayColumn({ day, today, tasks, onOpen, moving }: { day: string; today: string; tasks: TaskWithRelations[]; onOpen: (t: TaskWithRelations) => void; moving: Set<string> }) {
  const { setNodeRef, isOver } = useDroppable({ id: `plan-day:${day}` })
  const w = weekday(day)
  return (
    <div ref={setNodeRef} data-testid="plan-day" className={cn(
      "grid min-h-[140px] content-start gap-1.5 rounded-lg border bg-background p-2 transition-colors",
      (w === 0 || w === 6) && "opacity-75",
      isOver && "border-[var(--brand)] bg-[var(--brand-tint)] opacity-100",
    )}>
      <div className="flex items-baseline justify-between text-[12px] font-semibold">
        <span className={day === today ? "text-[var(--brand)]" : ""}>{planDayLabel(day, today)}</span>
        <span className="font-medium text-muted-foreground">{tasks.length || ""}</span>
      </div>
      {tasks.map((t) => <DayCard key={t.id} task={t} onOpen={onOpen} busy={moving.has(t.id)} />)}
    </div>
  )
}

/** A day's task: dragged to another day, or clicked to open (routine and track steps only open). */
function DayCard({ task, onOpen, busy }: { task: TaskWithRelations; onOpen: (t: TaskWithRelations) => void; busy: boolean }) {
  const fixed = !!task.routineId || !!task.trackId
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `plan-task:${task.id}`, data: { task }, disabled: fixed })
  return (
    <button ref={setNodeRef} type="button" {...attributes} {...listeners} onClick={() => onOpen(task)} data-testid="plan-day-card"
      className={cn("rounded-md border bg-card px-2 py-1.5 text-left text-[12.5px] leading-snug hover:border-[var(--brand)]", !fixed && "cursor-grab active:cursor-grabbing", (isDragging || busy) && "opacity-40")}>
      <span className="line-clamp-2">{task.title}</span>
    </button>
  )
}

function OverdueCard({ task, today, onMove, onOpen, busy }: { task: TaskWithRelations; today: string; onMove: PlanViewProps["onMove"]; onOpen: PlanViewProps["onOpen"]; busy: boolean }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `plan-task:${task.id}`, data: { task } })
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} data-testid="plan-overdue-card"
      className={cn("grid cursor-grab gap-1 rounded-md border bg-card px-2 py-1.5 text-[12.5px] active:cursor-grabbing", (isDragging || busy) && "opacity-40")}>
      <button type="button" onClick={() => onOpen(task)} className="text-left leading-snug hover:underline"><span className="line-clamp-2">{task.title}</span></button>
      <OverdueMeta task={task} today={today} />
      <Shortcuts task={task} today={today} onMove={onMove} busy={busy} />
    </div>
  )
}

function OverdueMeta({ task, today }: { task: TaskWithRelations; today: string }) {
  const late = lateDays(task, today) || Math.max(1, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${boardDay(task)}T00:00:00Z`)) / 86_400_000))
  const project = task.projects?.[0]?.project?.name
  return (
    <span className="flex flex-wrap items-center gap-1">
      {project && <span className="rounded border bg-background px-1.5 text-[11px] text-muted-foreground">{project}</span>}
      {isFollowUp(task) && <span className="rounded border bg-background px-1.5 text-[11px] text-muted-foreground">follow-up</span>}
      <span className="rounded bg-[var(--danger)]/10 px-1.5 text-[11px] font-semibold text-[var(--danger)]">{late}d</span>
    </span>
  )
}

function Shortcuts({ task, today, onMove, busy }: { task: TaskWithRelations; today: string; onMove: PlanViewProps["onMove"]; busy: boolean }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const pick = anchor !== null
  // A press on a shortcut must not start a drag.
  const stop = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation() }
  return (
    <span className="relative flex flex-wrap gap-1" {...stop}>
      {planShortcuts(today).map((s) => (
        <button key={s.label} type="button" disabled={busy} onClick={() => onMove(task, s.day)} data-testid="plan-shortcut"
          className="min-h-7 rounded-md border bg-card px-2 text-[11.5px] text-muted-foreground hover:border-[var(--brand)] hover:text-[var(--brand)] disabled:opacity-50">{s.label}</button>
      ))}
      <button type="button" disabled={busy} aria-label="Pick a date" title="Pick a date" onClick={(e) => { const el = e.currentTarget; setAnchor((a) => (a ? null : el)) }}
        className="inline-flex min-h-7 items-center rounded-md border bg-card px-1.5 text-muted-foreground hover:border-[var(--brand)] hover:text-[var(--brand)] disabled:opacity-50"><CalendarDays className="h-3.5 w-3.5" /></button>
      {pick && (
        <QuickDatesPopover anchor={anchor} portal title={isFollowUp(task) ? "Remind me" : "Move to"} snooze={isFollowUp(task)}
          onClose={() => setAnchor(null)} onPick={(day) => { setAnchor(null); onMove(task, day) }} />
      )}
    </span>
  )
}

/** Phone: the overdue list with shortcuts, and each day's load, tap to see it (option B). */
function PlanList({ overdue, columns, today, onMove, onOpen, moving }: PlanViewProps) {
  const [open, setOpen] = useState<string | null>(null)
  const most = Math.max(4, ...columns.map((c) => c.tasks.length))
  return (
    <div className="grid gap-3" data-testid="plan-list">
      {overdue.length > 0 && (
        <div className="grid gap-1.5">
          {overdue.map((t) => (
            <div key={t.id} className={cn("grid gap-1.5 rounded-lg border bg-card px-2.5 py-2 text-[13px]", moving.has(t.id) && "opacity-40")}>
              <button type="button" onClick={() => onOpen(t)} className="text-left leading-snug">{t.title}</button>
              <OverdueMeta task={t} today={today} />
              <Shortcuts task={t} today={today} onMove={onMove} busy={moving.has(t.id)} />
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-1">
        {columns.map((c) => {
          const isOpen = open === c.day
          return (
            <div key={c.day} className="rounded-lg border bg-background">
              <button type="button" onClick={() => setOpen(isOpen ? null : c.day)} aria-expanded={isOpen}
                className="grid min-h-10 w-full grid-cols-[72px_1fr_auto_auto] items-center gap-2 px-2.5 text-left text-[12.5px]">
                <b className={c.day === today ? "text-[var(--brand)]" : ""}>{planDayLabel(c.day, today)}</b>
                <span className="h-1.5 overflow-hidden rounded-full bg-[var(--shell-line)]"><span className="block h-full bg-[var(--brand)]" style={{ width: `${Math.round((c.tasks.length / most) * 100)}%` }} /></span>
                <span className="tabular-nums text-muted-foreground">{c.tasks.length}</span>
                <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", isOpen && "rotate-180")} />
              </button>
              {isOpen && (
                <div className="grid gap-1 px-2.5 pb-2">
                  {c.tasks.length === 0 ? <span className="text-[12px] text-muted-foreground">Nothing yet</span> : c.tasks.map((t) => (
                    <button key={t.id} type="button" onClick={() => onOpen(t)} className="truncate text-left text-[12.5px] hover:underline">{t.title}</button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
