"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { DateInput } from "@/components/ui/date-input"
import { AlertTriangle, Check, FileText, Flag, Loader2, MoreHorizontal, RotateCw, ArrowRight, Star, CornerDownRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { dayOf, defaultRemindDay, isFollowUp, isStarred, localDayString } from "@/lib/follow-ups"
import { patchTask, taskAction } from "@/lib/task-api"
import type { TaskWithRelations } from "@/types/task"
import { isNoopPlan, revertPlan, taskSnapshot, type TaskSnapshot } from "@/lib/task-snapshot"
import { Counters, DialogFooterActions, PersonAvatar, QuickDatesPopover, WhatNowButton, WhatNowPanel } from "./task-bits"
import { McpBadge } from "@/components/ui/mcp-badge"
import { PeoplePicker, PersonSearch, ProjectPicker, useKnownPeople, type PickerPerson, type PickerProject } from "./task-pickers"
import { FollowUpDialog } from "./follow-up-dialog"
import { TaskComments } from "./task-comments"
import { TrackInTask } from "@/components/tracks/track-in-task"
import { RoutineInTask } from "@/components/routines/routine-in-task"
import { checkRoutineMove, RoutineMoveDialog, type RoutineMode, type RoutineMoveCheck } from "@/components/routines/routine-move-dialog"
import { announceTasksChanged } from "@/lib/tasks-changed"
import { toast } from "@/components/toaster"
import type { SaveTaskResult } from "@/hooks/use-task-dialog-actions"
import { DictateButton, useDictationInsert } from "@/components/dictation/dictate-button"

/**
 * TSK-13 — the task dialog, after mockup D2: the title is the header (the
 * star before it, only for a task scheduled today), the worked/postponed
 * counters sit under it, the fields are property rows. An existing task saves
 * itself. A new one asks "Who does it?" first: me → a task, another person →
 * a follow-up (mockup nova-tarefa B). An existing follow-up opens the
 * follow-up detail instead (acompanhamentos-v6).
 *
 * TSK-16 — the state actions left the footer (people were completing tasks by
 * accident: the bottom-right corner, where the hand goes to close, held the
 * primary "Complete"). They now live in a "What now?" block at the end of the
 * body, just before the footer (variant D2): Worked ▾ · Postpone ▾ ·
 * Complete, each with its own tint and none of them the footer-primary style.
 * The footer is only Cancel / OK: OK closes (like ✕ and Esc) and Cancel
 * reverts the autosaved edits to the snapshot taken when the dialog opened
 * (saving path 1, `src/lib/task-snapshot.ts`). Cancel never undoes a "What
 * now?" action — those are immediate, and come with their own undo toast.
 */

export interface TaskFormData {
  id?: string
  title: string
  description: string
  priority: "HIGH" | "MEDIUM" | "LOW" | "NONE"
  dueDate: string
  scheduledDate: string
  projectIds: string[]
  personIds: string[]
  /** Follow-up: who delivers it (absent/null = me). */
  assigneePersonId?: string | null
  /** Follow-up: when to remind me (default: day after their deadline, or 14 days). */
  remindOn?: string
  agreedInNoteId?: string | null
  today?: string
  /** TSK-12: create it starred (my own task). */
  starred?: boolean
}

interface TaskDialogProps {
  open: boolean
  onClose: () => void
  /**
   * Creates a new task or follow-up (the parent POSTs the data and closes the
   * dialog on success). `{ ok: false }` keeps the dialog open with a toast.
   */
  onSave: (data: TaskFormData) => Promise<SaveTaskResult | void> | SaveTaskResult | void
  onCancel?: (id: string) => void | Promise<void>        // Cancel task (archive with reason=cancelled)
  onToggleStatus?: (id: string, currentStatus: string) => void
  onWorkedOn?: (id: string, nextDate: string, note?: string, routineMode?: string) => void | Promise<void>  // "Worked on it, resume on..."
  /** An existing task changed (autosave or an action): the parent updates its copy. */
  onChanged?: (task: TaskWithRelations) => void
  /** The dialog archived the task. */
  onRemoved?: (id: string) => void
  /** The dialog created another task (follow-up task). */
  onCreated?: (task: TaskWithRelations) => void
  task?: TaskWithRelations | null
  projects: PickerProject[]
  people?: PickerPerson[]
  defaultProjectIds?: string[]
  defaultPersonIds?: string[]
  defaultDate?: string
  defaultTitle?: string
  defaultDescription?: string
  /** "+ Follow-up": open the new dialog on "Who does it?" = another person. */
  defaultMode?: "task" | "followup"
  defaultAssigneeId?: string
  /** Note the follow-up was agreed in (meeting sections). */
  defaultAgreedInNoteId?: string
}

const PRIORITIES = [
  { value: "NONE", label: "None", color: "var(--ink-ghost)" },
  { value: "LOW", label: "Low", color: "var(--flag-low)" },
  { value: "MEDIUM", label: "Medium", color: "var(--flag-medium)" },
  { value: "HIGH", label: "High", color: "var(--flag-high)" },
] as const

/** TSK-22 (phase 1): priority is replaced by the hidden order; flip to bring the picker back. */
const SHOW_PRIORITY = false

function PriorityPicker({ value, onChange }: { value: TaskFormData["priority"]; onChange: (v: TaskFormData["priority"]) => void }) {
  return (
    <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Priority">
      {PRIORITIES.map((p) => (
        <button key={p.value} type="button" role="radio" aria-checked={value === p.value} onClick={() => onChange(p.value)}
          className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-[3px] text-[12px] transition-colors",
            value === p.value ? "border-[var(--brand)] bg-[var(--brand-tint)] font-medium text-[var(--ink)]" : "border-[var(--shell-line-strong)] text-[var(--ink-muted)] hover:bg-[var(--shell-hover)]")}>
          <Flag className="h-3 w-3" style={{ color: p.color, fill: p.value === "NONE" ? "none" : p.color }} />
          {p.label}
        </button>
      ))}
    </div>
  )
}

export function PropRow({ label, children, tone }: { label: string; children: React.ReactNode; tone?: "danger" }) {
  return (
    <>
      <span className={cn("pt-1 text-[12.5px]", tone === "danger" ? "text-[var(--danger)]" : "text-[var(--ink-muted)]")}>{label}</span>
      <div className="min-w-0 text-[13px]">{children}</div>
    </>
  )
}

const dateInputClass = "h-7 w-[150px] text-[12.5px] md:text-[12.5px]"

/** "Mon 12 Oct" — the day in an action's undo toast. */
export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

export function TaskDialog(props: TaskDialogProps) {
  // The dialog keeps its own copy, so a conversion (task ↔ follow-up) made
  // inside it switches the view without the parent reopening it.
  const [current, setCurrent] = useState<TaskWithRelations | null>(props.task ?? null)
  useEffect(() => { setCurrent(props.task ?? null) }, [props.task, props.open])
  const { onChanged } = props
  const changed = useCallback((t: TaskWithRelations) => { setCurrent(t); onChanged?.(t) }, [onChanged])

  if (current && isFollowUp(current)) {
    return (
      <FollowUpDialog
        open={props.open}
        onClose={props.onClose}
        task={current}
        projects={props.projects}
        people={props.people ?? []}
        onChanged={changed}
        onToggleStatus={props.onToggleStatus}
        onRemoved={props.onRemoved}
        onCancel={props.onCancel}
        onCreated={props.onCreated}
      />
    )
  }
  if (current) return <EditTaskDialog {...props} task={current} onChanged={changed} />
  return <NewTaskDialog {...props} />
}

// ─── Existing task (autosave) ─────────────────────────────

function EditTaskDialog({ open, onClose, onCancel, onToggleStatus, onWorkedOn, onChanged, onRemoved, task, projects, people = [] }: TaskDialogProps & { task: TaskWithRelations; onChanged: (t: TaskWithRelations) => void }) {
  const today = localDayString()
  const [title, setTitle] = useState(task.title)
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const [menuOpen, setMenuOpen] = useState(false)
  const [datesFor, setDatesFor] = useState<null | "worked" | "postpone">(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [whoSearch, setWhoSearch] = useState(false)
  const [reverting, setReverting] = useState(false)
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const pending = useRef<Record<string, unknown>>({})
  // TSK-16: what the task looked like when the dialog opened — Cancel's target.
  const snapshot = useRef<TaskSnapshot | null>(null)
  // Every write (autosave PATCH, Worked / Postpone / star, archive) runs one
  // after the other: a slow autosave can no longer land after an action and
  // overwrite its result with a stale copy.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(fn, fn)
    queue.current = run.catch(() => undefined)
    return run
  }

  // Re-seed the text fields only when another task is opened.
  const seeded = useRef<string | null>(null)
  useEffect(() => {
    if (!open) { seeded.current = null; snapshot.current = null; return }
    if (seeded.current === task.id) return
    seeded.current = task.id
    snapshot.current = taskSnapshot(task)
    setTitle(task.title)
    setState("idle")
    setMenuOpen(false)
    setWhoSearch(false)
    setReverting(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `today` is stable for the life of the dialog
  }, [open, task])

  const save = (patch: Record<string, unknown>) => {
    setState("saving")
    return serial(async () => {
      try {
        const updated = await patchTask(task.id, patch)
        onChanged(updated)
        setState("saved")
      } catch {
        setState("error")
      }
    })
  }

  // Text fields: debounced; flushed when the dialog closes.
  const saveLater = (field: "title" | "description", value: string, delay = 700) => {
    pending.current[field] = value
    clearTimeout(timers.current[field])
    timers.current[field] = setTimeout(() => flush(field), delay)
  }
  const flush = (field?: string) => {
    const fields = field ? [field] : Object.keys(pending.current)
    const patch: Record<string, unknown> = {}
    for (const f of fields) {
      if (!(f in pending.current)) continue
      clearTimeout(timers.current[f])
      const v = pending.current[f]
      delete pending.current[f]
      if (f === "title" && !(v as string).trim()) continue
      patch[f] = f === "title" ? (v as string).trim() : v
    }
    if (Object.keys(patch).length) save(patch)
  }
  /** ✕ / Esc / OK: flush what is pending and close. Nothing is undone. */
  const close = () => { flush(); onClose() }

  const isDone = task.status === "DONE"
  const scheduled = dayOf(task.scheduledDate) ?? ""

  // RTN-02: a routine task reaching its next occurrence asks what to do.
  // Resolves undefined when there is nothing to ask, null on Cancel.
  const [routineMove, setRoutineMove] = useState<{ to: string; check: RoutineMoveCheck; resolve: (m: RoutineMode | null) => void } | null>(null)
  const askRoutineMode = async (day: string): Promise<RoutineMode | null | undefined> => {
    setDatesFor(null)
    const check = await checkRoutineMove(task, day)
    if (!check) return undefined
    return new Promise((resolve) => setRoutineMove({ to: day, check, resolve }))
  }
  // The star (important) lasts until the task is done.
  const canStar = !isDone
  // FOC-01: my own project task (not a routine's, a track step or someone else's) can drop its date for the project's queue.
  const queueProject = !task.routineId && !task.trackId && !task.assigneePersonId && task.projects[0]
    ? (task.projects[0].project.parent?.name ?? task.projects[0].project.name)
    : null
  const starred = canStar && isStarred(task)
  const due = dayOf(task.dueDate) ?? ""
  const scheduledAfterDue = !!scheduled && !!due && scheduled > due

  /**
   * TSK-16 Cancel: put the editable fields back where they were when the
   * dialog opened, in one PATCH queued behind the autosave. The pending
   * debounced text is dropped (it would only be overwritten). Actions taken
   * in "What now?" are not touched — they have their own undo toast.
   */
  const cancelEdits = async () => {
    for (const key of Object.keys(pending.current)) clearTimeout(timers.current[key])
    pending.current = {}
    const before = snapshot.current
    const plan = before
      ? revertPlan(before, taskSnapshot(task, { title }))
      : { patch: null, starAction: null }
    if (!before || isNoopPlan(plan)) { onClose(); return }
    setReverting(true)
    setState("saving")
    await serial(async () => {
      try {
        if (plan.patch) onChanged(await patchTask(task.id, plan.patch))
        if (plan.starAction) {
          const res = await taskAction(task.id, plan.starAction)
          if (res && typeof res === "object" && "id" in res) onChanged(res as TaskWithRelations)
        }
        toast({ message: "Changes reverted" })
      } catch {
        toast({ message: "Couldn't revert the changes. Try again." })
      }
    })
    setReverting(false)
    onClose()
  }

  const runAction = (fn: () => Promise<unknown>) => {
    setState("saving")
    return serial(async () => {
      try {
        const res = await fn()
        if (res && typeof res === "object" && "id" in res) onChanged(res as TaskWithRelations)
        setState("saved")
        return res
      } catch {
        setState("error")
        return null
      }
    })
  }

  /**
   * TSK-16: a "What now?" action is immediate, so it announces itself with an
   * undo toast — Cancel in the footer would not bring it back. Undo puts the
   * scheduled day where it was (the counter row it left behind stays).
   */
  const movedToast = (label: string, day: string) => {
    const previous = dayOf(task.scheduledDate) ?? ""
    toast({
      message: `${label} · ${formatDay(day)}`,
      actions: [{
        label: "Undo",
        onClick: async () => {
          try { onChanged(await patchTask(task.id, { scheduledDate: previous || null })) }
          catch { toast({ message: "Couldn't undo. Try again." }) }
        },
      }],
    })
  }

  const archive = async () => {
    setMenuOpen(false)
    flush()
    const res = await serial(() => fetch(`/api/tasks/${task.id}`, { method: "DELETE" }).catch(() => null))
    if (res?.ok) { onRemoved?.(task.id); onClose() }
    else toast({ message: "Couldn't archive the task. Try again." })
  }

  const pickers = useKnownPeople(people as PickerPerson[])

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="gap-0 p-0 grid-cols-[minmax(0,1fr)] overflow-x-hidden sm:max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto" aria-describedby={undefined} showCloseButton={false}>
        {/* Header: star, editable title, ⋯, close */}
        <div className="flex items-start gap-2 px-4 pb-1.5 pt-4">
          <DialogTitle className="sr-only">{task.title}</DialogTitle>
          {canStar && (
            <button type="button" data-testid="dialog-star" aria-label={starred ? "Remove the star" : "Mark as important"} aria-pressed={starred} title={starred ? "Important" : "Mark as important"}
              onClick={() => runAction(() => taskAction(task.id, starred ? "unstar" : "star"))}
              className="mt-[3px] shrink-0 rounded-md p-0.5 text-[var(--star)] hover:bg-[var(--shell-hover)]">
              <Star className="h-4 w-4" style={{ fill: starred ? "currentColor" : "none" }} />
            </button>
          )}
          <textarea
            aria-label="Title"
            value={title}
            rows={1}
            onChange={(e) => { setTitle(e.target.value); saveLater("title", e.target.value) }}
            onBlur={() => flush("title")}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); flush("title"); (e.target as HTMLTextAreaElement).blur() } }}
            className={cn("field-sizing-content min-h-[28px] w-0 min-w-0 flex-1 resize-none [overflow-wrap:anywhere] bg-transparent text-[17px] font-semibold leading-snug text-[var(--ink)] outline-none", isDone && "line-through text-[var(--ink-faint)]")}
          />
          <div className="relative flex shrink-0 items-center gap-0.5 pt-0.5">
            <button type="button" aria-label="More" onClick={() => setMenuOpen((v) => !v)} className="rounded-md p-1 text-[var(--ink-faint)] hover:bg-[var(--shell-hover)] hover:text-[var(--ink)]">
              <MoreHorizontal className="h-4 w-4" />
            </button>
            <button type="button" aria-label="Close" onClick={close} className="rounded-md p-1 text-[18px] leading-none text-[var(--ink-faint)] hover:bg-[var(--shell-hover)] hover:text-[var(--ink)]">×</button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-40 rounded-lg border border-[var(--shell-line-strong)] bg-[var(--card-bg)] p-1 shadow-[var(--card-shadow-drag)]">
                {onCancel && <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onCancel(task.id); onClose() }} className="w-full rounded-md px-2 py-1.5 text-left text-[12.5px] text-[var(--danger)] hover:bg-[var(--shell-hover)]">Cancel task</button>}
                <button type="button" role="menuitem" onClick={archive} className="w-full rounded-md px-2 py-1.5 text-left text-[12.5px] text-[var(--ink)] hover:bg-[var(--shell-hover)]">Archive</button>
              </div>
            )}
          </div>
        </div>

        {/* Counters + save state (status changes only through "What now?" and ⋯) */}
        <div className="flex min-h-[18px] flex-wrap items-center gap-1.5 px-4 pb-2.5">
          <Counters worked={task.workedCount} postponed={task.postponedCount} />
          <McpBadge record={task} />
          <span className="ml-auto text-[11px] text-[var(--ink-faint)]" aria-live="polite">
            {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? <span className="text-[var(--danger)]">Couldn&apos;t save</span> : ""}
          </span>
        </div>

        {task.followUpOf && (
          <p className="flex items-center gap-1 px-4 pb-2 text-[12px] text-[var(--ink-muted)]">
            <CornerDownRight className="h-3 w-3" /> Chasing: {task.followUpOf.title}{task.followUpOf.assignee ? ` (⏳ ${task.followUpOf.assignee.name})` : ""}
          </p>
        )}

        {/* TSK-20: dated comments instead of a description (VOZ-02: or dictate one) */}
        <TaskComments task={task} open={open} onChanged={onChanged} />

        {/* Property rows */}
        <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-x-2.5 gap-y-2.5 px-4 pb-4">
          <PropRow label="Who does it?">
            {whoSearch ? (
              <PersonSearch people={pickers} autoFocus placeholder="Who will deliver it?" onDismiss={() => setWhoSearch(false)}
                onPick={(p) => { setWhoSearch(false); save({ assigneePersonId: p.id }) }} />
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-tint)] px-2 py-[2px] text-[12px] font-medium text-[var(--brand)]">Me</span>
                <button type="button" onClick={() => setWhoSearch(true)} className="text-[12px] text-[var(--ink-faint)] hover:text-[var(--ink)]">Someone else → follow-up</button>
              </div>
            )}
          </PropRow>
          {/* The routine behind a recurring task, editable here (keep in step with the Routines page) */}
          {task.routineId && (
            <PropRow label="Repeats">
              <RoutineInTask routineId={task.routineId} onSaved={close} />
            </PropRow>
          )}
          <PropRow label="Scheduled" tone={scheduledAfterDue ? "danger" : undefined}>
            <span className="flex flex-wrap items-center gap-2">
              <DateInput aria-label="Scheduled" value={scheduled} onChange={(v) => save({ scheduledDate: v || null })} className={dateInputClass} />
              {(task.routineId || task.trackId) && <span className="text-[11.5px] text-[var(--ink-faint)]">this one only</span>}
            </span>
          </PropRow>
          <PropRow label="Deadline">
            <DateInput aria-label="Deadline" value={due} onChange={(v) => save({ dueDate: v || null })} className={dateInputClass} />
            {scheduledAfterDue && (
              <p className="mt-1 flex items-center gap-1 text-[11.5px] text-[var(--danger)]"><AlertTriangle className="h-3 w-3" /> Scheduled after its deadline.</p>
            )}
          </PropRow>
          {/* TSK-22: priority hidden; the order is set on the project's list (▲/▼, drag). */}
          {SHOW_PRIORITY && (
            <PropRow label="Priority">
              <PriorityPicker value={task.priority} onChange={(v) => save({ priority: v })} />
            </PropRow>
          )}
          <PropRow label="Projects">
            <ProjectPicker projects={projects} selected={task.projects.map((p) => p.projectId)} onChange={(ids) => save({ projectIds: ids })} />
          </PropRow>
          <PropRow label="People">
            <PeoplePicker people={pickers.length ? pickers : task.people.map((p) => p.person)} selected={task.people.map((p) => p.personId)} onChange={(ids) => save({ personIds: ids })} />
          </PropRow>
          {task.noteId && (
            <PropRow label="From">
              <a href={`/notes/${task.noteId}`} className="inline-flex items-center gap-1 text-[12.5px] text-[var(--ink-muted)] hover:text-[var(--ink)]"><FileText className="h-3 w-3" /> Origin note</a>
            </PropRow>
          )}
        </div>


        {/* TRK-01: the track this step belongs to (keep in step with the Tracks page) */}
        {task.trackId && <TrackInTask trackId={task.trackId} taskId={task.id} />}

        {/* TSK-16 "What now?": the state actions, in the body, before the footer */}
        {!isDone && (
          <WhatNowPanel note={<>
            Worked on it, postponed or done — these apply right away. &ldquo;Discard changes&rdquo; below only undoes the fields.
            {onCancel && (
              <>
                {" "}
                <button type="button" data-testid="what-now-cancel-task"
                  onClick={() => { flush(); onCancel(task.id); onClose() }}
                  className="font-medium text-[var(--danger)] underline-offset-2 hover:underline">
                  Won&rsquo;t do it? Cancel the task
                </button>
              </>
            )}
          </>}>
            <span className="relative flex flex-1">
              <WhatNowButton tone="worked" onClick={(e) => { setAnchor(e.currentTarget); setDatesFor((v) => (v === "worked" ? null : "worked")) }}>
                <RotateCw className="h-3 w-3" /> Worked ▾
              </WhatNowButton>
              {datesFor === "worked" && (
                <QuickDatesPopover anchor={anchor} side="top" title="Worked on it · continue on" tone="worked" includeToday withNote
                  onClose={() => setDatesFor(null)}
                  onPick={async (day, note) => {
                    const routineMode = await askRoutineMode(day)
                    if (routineMode === null) return
                    flush()
                    movedToast("Worked on it", day)
                    // After the pending autosave, so the two never cross.
                    if (onWorkedOn) { await serial(async () => { await onWorkedOn(task.id, day, note, routineMode) }); return }
                    await runAction(() => taskAction(task.id, "worked_on", { date: day, ...(note && { note }), ...(routineMode && { routineMode }) }))
                    onClose()
                  }} />
              )}
            </span>
            <span className="relative flex flex-1">
              <WhatNowButton tone="postpone" onClick={(e) => { setAnchor(e.currentTarget); setDatesFor((v) => (v === "postpone" ? null : "postpone")) }}>
                <ArrowRight className="h-3 w-3" /> Postpone ▾
              </WhatNowButton>
              {datesFor === "postpone" && (
                <QuickDatesPopover anchor={anchor} side="top" title="Postpone to" tone="postponed"
                  // FOC-01: no date — the task waits in its project's queue (worked on in a focus block).
                  noDate={queueProject ? {
                    label: "No date · project queue",
                    hint: `Do it in a ${queueProject} focus block`,
                    onPick: () => {
                      flush()
                      save({ scheduledDate: null })
                      toast({ message: `No date: it waits in ${queueProject}'s queue` })
                      onClose()
                    },
                  } : undefined}
                  // An overdue task can be brought back to today (reviewing late items).
                  includeToday={!!scheduled && scheduled < today}
                  onClose={() => setDatesFor(null)}
                  onPick={async (day) => {
                    const routineMode = await askRoutineMode(day)
                    if (routineMode === null) return
                    flush()
                    movedToast("Postponed", day)
                    await runAction(() => taskAction(task.id, "postpone", { date: day, ...(routineMode && { routineMode }) }))
                    if (routineMode) announceTasksChanged()
                    onClose()
                  }} />
              )}
            </span>
            <WhatNowButton tone="complete" onClick={() => { flush(); onToggleStatus?.(task.id, task.status); onClose() }}>
              <Check className="h-3.5 w-3.5" /> Complete
            </WhatNowButton>
          </WhatNowPanel>
        )}

        {/* TSK-16 footer: Cancel (revert) · OK (just closes) */}
        <DialogFooterActions busy={reverting} onCancel={cancelEdits} onOk={close} />
        {routineMove && (
          <RoutineMoveDialog title={task.title} to={routineMove.to} check={routineMove.check}
            onConfirm={(m) => { routineMove.resolve(m); setRoutineMove(null) }}
            onCancel={() => { routineMove.resolve(null); setRoutineMove(null) }} />
        )}
      </DialogContent>
    </Dialog>
  )
}

// ─── New task / new follow-up ─────────────────────────────

function NewTaskDialog({ open, onClose, onSave, projects, people = [], defaultProjectIds, defaultPersonIds, defaultDate, defaultTitle, defaultDescription, defaultMode, defaultAssigneeId, defaultAgreedInNoteId }: TaskDialogProps) {
  const today = localDayString()
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const descriptionRef = useRef<HTMLTextAreaElement>(null)
  const dictateDescription = useDictationInsert(descriptionRef, description, setDescription)
  const [priority, setPriority] = useState<TaskFormData["priority"]>("NONE")
  const [dueDate, setDueDate] = useState("")
  const [scheduledDate, setScheduledDate] = useState("")
  const [projectIds, setProjectIds] = useState<string[]>([])
  const [personIds, setPersonIds] = useState<string[]>([])
  const [peopleTouched, setPeopleTouched] = useState(false)
  const [assignee, setAssignee] = useState<string | null>(null)
  const [whoSearch, setWhoSearch] = useState(false)
  const [remindOn, setRemindOn] = useState("")
  const [remindTouched, setRemindTouched] = useState(false)
  const [agreedIn, setAgreedIn] = useState<string>("")
  const [notes, setNotes] = useState<{ id: string; title: string; date: string | null }[]>([])
  const [submitting, setSubmitting] = useState(false)
  const [starred, setStarred] = useState(false)
  const submittingRef = useRef(false)

  useEffect(() => {
    if (!open) return
    setStarred(false)
    submittingRef.current = false
    setSubmitting(false)
    setTitle(defaultTitle ?? "")
    setDescription(defaultDescription ?? "")
    setPriority("NONE")
    setDueDate("")
    setScheduledDate(defaultDate ?? "")
    setProjectIds(defaultProjectIds ?? [])
    setPersonIds(defaultPersonIds ?? [])
    setPeopleTouched(!!defaultPersonIds?.length)
    setAssignee(defaultAssigneeId ?? null)
    setWhoSearch(defaultMode === "followup" && !defaultAssigneeId)
    setRemindOn("")
    setRemindTouched(false)
    setAgreedIn(defaultAgreedInNoteId ?? "")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // Seed the people involved from the projects' members until the user edits them.
  useEffect(() => {
    if (peopleTouched) return
    const seeded = new Set<string>()
    for (const id of projectIds) projects.find((p) => p.id === id)?.personIds?.forEach((pid) => seeded.add(pid))
    setPersonIds([...seeded])
  }, [projectIds, projects, peopleTouched])

  // A follow-up's notes (where it was agreed): the person's latest notes.
  useEffect(() => {
    if (!assignee) { setNotes([]); return }
    let alive = true
    fetch(`/api/notes?personId=${encodeURIComponent(assignee)}&isDraft=false`)
      .then((r) => (r.ok ? r.json() : []))
      .then((list: { id: string; title: string; date: string | null }[]) => { if (alive) setNotes(list.slice(0, 12).map((n) => ({ id: n.id, title: n.title, date: n.date }))) })
      .catch(() => {})
    return () => { alive = false }
  }, [assignee])

  const followUp = !!assignee
  // TSK-12: same rule as the edit dialog — the star is today's commitment, so
  // it is offered only for my own task scheduled today.
  const canStar = !followUp
  const pickers = useKnownPeople(people as PickerPerson[])
  const assigneePerson = pickers.find((p) => p.id === assignee) ?? null
  const remindDefault = defaultRemindDay(dueDate || null, today)
  const remind = remindTouched ? remindOn : remindDefault

  // "Who does it?" suggestions: the project's people and the ones passed in.
  const suggestions = useMemo(() => {
    const ids = new Set<string>()
    for (const id of projectIds) projects.find((p) => p.id === id)?.personIds?.forEach((pid) => ids.add(pid))
    defaultPersonIds?.forEach((id) => ids.add(id))
    if (assignee) ids.add(assignee)
    return [...ids].map((id) => pickers.find((p) => p.id === id)).filter(Boolean).slice(0, 4) as PickerPerson[]
  }, [projectIds, projects, defaultPersonIds, assignee, pickers])

  const submit = async () => {
    if (!title.trim() || submittingRef.current) return
    if (whoSearch && !assignee) return
    submittingRef.current = true
    setSubmitting(true)
    const failed = (error: string) => {
      submittingRef.current = false
      setSubmitting(false)
      toast({ message: error })
    }
    let result: SaveTaskResult | void
    try {
      result = await onSave({
        title: title.trim(),
        description: description.trim(),
        priority: followUp ? "NONE" : priority,
        dueDate,
        scheduledDate: followUp ? remind : scheduledDate,
        projectIds,
        personIds: followUp ? personIds.filter((id) => id !== assignee) : personIds,
        ...(followUp && { assigneePersonId: assignee, remindOn: remind, agreedInNoteId: agreedIn || null, today }),
        ...(canStar && starred && { starred: true, today }),
      })
    } catch {
      failed("Couldn't create the task. Try again.")
      return
    }
    // The parent closes the dialog on success; a failure keeps what was typed.
    if (result && !result.ok) failed(result.error)
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="gap-0 p-0 grid-cols-[minmax(0,1fr)] overflow-x-hidden sm:max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto" aria-describedby={undefined}>
        <form onSubmit={(e) => { e.preventDefault(); submit() }}>
          <div className="px-4 pb-1 pt-4">
            <DialogTitle className="text-[12px] font-medium text-[var(--ink-muted)]">{followUp ? "New follow-up" : "New task"}</DialogTitle>
            <div className="flex items-start gap-2">
            {canStar && (
              <button type="button" data-testid="new-task-star" aria-label={starred ? "Remove the star" : "Mark as important"} aria-pressed={starred} title={starred ? "Important" : "Mark as important"}
                onClick={() => setStarred((v) => !v)}
                className="mt-[7px] shrink-0 rounded-md p-0.5 text-[var(--star)] hover:bg-[var(--shell-hover)]">
                <Star className="h-4 w-4" style={{ fill: starred ? "currentColor" : "none" }} />
              </button>
            )}
            <textarea
              aria-label="Title"
              value={title}
              autoFocus
              rows={1}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit() } }}
              placeholder={followUp ? "What are they going to deliver?" : "What needs to be done?"}
              className="field-sizing-content mt-1 min-h-[28px] w-full min-w-0 resize-none [overflow-wrap:anywhere] bg-transparent text-[17px] font-semibold leading-snug text-[var(--ink)] outline-none placeholder:font-normal placeholder:text-[var(--ink-faint)]"
            />
            </div>
          </div>

          {/* Who does it? */}
          <div className="flex flex-wrap items-center gap-1.5 px-4 py-2" role="radiogroup" aria-label="Who does it?">
            <span className="mr-0.5 text-[12px] text-[var(--ink-muted)]">Who does it?</span>
            <button type="button" role="radio" aria-checked={!assignee && !whoSearch} onClick={() => { setAssignee(null); setWhoSearch(false) }}
              className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-[2px] text-[12px]", !assignee && !whoSearch ? "border-[var(--brand)] bg-[var(--brand-tint)] font-medium text-[var(--brand)]" : "border-[var(--shell-line-strong)] text-[var(--ink-muted)]")}>
              Me
            </button>
            {suggestions.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={assignee === p.id} onClick={() => { setAssignee(p.id); setWhoSearch(false) }}
                className={cn("inline-flex items-center gap-1 rounded-full border py-[1px] pl-[2px] pr-2 text-[12px]", assignee === p.id ? "border-[var(--followup-accent)] bg-[var(--postponed-tint)] font-medium text-[var(--ink)]" : "border-[var(--shell-line-strong)] text-[var(--ink-muted)]")}>
                <PersonAvatar person={{ name: p.name, avatarUrl: p.avatarUrl ?? null }} size={18} className="ring-0" />
                {p.name.split(/\s+/)[0]}{assignee === p.id ? " ⏳" : ""}
              </button>
            ))}
            {!whoSearch && (
              <button type="button" onClick={() => setWhoSearch(true)} className="text-[12px] text-[var(--ink-faint)] hover:text-[var(--ink)]">🔍 Someone else…</button>
            )}
          </div>
          {whoSearch && (
            <div className="px-4 pb-2">
              <PersonSearch people={pickers} autoFocus placeholder="Who will deliver it?" onDismiss={() => setWhoSearch(false)}
                onPick={(p) => { setAssignee(p.id); setWhoSearch(false) }} />
            </div>
          )}

          {followUp && (
            <p className="mx-4 mb-2 rounded-lg bg-[var(--postponed-tint)] px-3 py-2 text-[12px] text-[var(--ink-soft)]">
              ⏳ {assigneePerson?.name.split(/\s+/)[0] ?? "They"} will do it. Kogno keeps it off your work and brings it back on the day to check, with a nudge on WhatsApp or email.
            </p>
          )}

          <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-x-2.5 gap-y-2.5 px-4 pb-3 pt-1">
            {followUp ? (
              <>
                <PropRow label="Until">
                  <DateInput aria-label="Their deadline" value={dueDate} onChange={setDueDate} className={dateInputClass} />
                  <p className="mt-0.5 text-[11px] text-[var(--ink-faint)]">Their deadline, if you agreed one</p>
                </PropRow>
                <PropRow label="Remind me">
                  <DateInput aria-label="Remind me" value={remind} onChange={(v) => { setRemindOn(v); setRemindTouched(true) }} className={dateInputClass} />
                  <p className="mt-0.5 text-[11px] text-[var(--ink-faint)]">{dueDate ? "By default, the day after their deadline" : "By default, in two weeks"}</p>
                </PropRow>
              </>
            ) : (
              <>
                <PropRow label="Scheduled">
                  <DateInput aria-label="Scheduled" value={scheduledDate} onChange={setScheduledDate} className={dateInputClass} />
                </PropRow>
                <PropRow label="Deadline">
                  <DateInput aria-label="Deadline" value={dueDate} onChange={setDueDate} className={dateInputClass} />
                </PropRow>
                {SHOW_PRIORITY && (
                  <PropRow label="Priority">
                    <PriorityPicker value={priority} onChange={setPriority} />
                  </PropRow>
                )}
              </>
            )}
            <PropRow label={followUp ? "Project" : "Projects"}>
              <ProjectPicker projects={projects} selected={projectIds} onChange={setProjectIds} />
            </PropRow>
            <PropRow label="Involved">
              <PeoplePicker people={pickers} selected={personIds.filter((id) => id !== assignee)} exclude={assignee ? [assignee] : []}
                onChange={(ids) => { setPeopleTouched(true); setPersonIds(ids) }} />
            </PropRow>
            {followUp && (
              <PropRow label="Agreed in">
                <select aria-label="Agreed in" value={agreedIn} onChange={(e) => setAgreedIn(e.target.value)}
                  className="h-7 max-w-full rounded-md border border-[var(--shell-line-strong)] bg-transparent px-2 text-[12.5px] text-[var(--ink)]">
                  <option value="">— optional —</option>
                  {defaultAgreedInNoteId && !notes.some((n) => n.id === defaultAgreedInNoteId) && <option value={defaultAgreedInNoteId}>This note</option>}
                  {notes.map((n) => <option key={n.id} value={n.id}>📝 {n.title}{n.date ? ` · ${n.date.slice(0, 10)}` : ""}</option>)}
                </select>
              </PropRow>
            )}
          </div>

          <div className="relative mx-4 mb-3 flex flex-col">
            <textarea
              ref={descriptionRef}
              aria-label="First comment"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Add a comment…"
              rows={4}
              className="field-sizing-content min-h-[96px] max-h-[40vh] overflow-y-auto w-full min-w-0 resize-none [overflow-wrap:anywhere] rounded-lg border border-[var(--shell-line)] bg-transparent px-2.5 py-2 pr-9 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus:border-[var(--brand)]"
            />
            <DictateButton onText={dictateDescription} className="absolute bottom-1.5 right-1.5" label="Dictate a comment" />
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-[var(--shell-line)] bg-[var(--shell-topbar)] px-4 py-3">
            <span className="text-[11.5px] text-[var(--ink-faint)]">{followUp ? "No priority or star: it isn't your work" : "Enter creates"}</span>
            <button type="submit" disabled={!title.trim() || submitting || (whoSearch && !assignee)}
              className={cn("inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-50", followUp ? "bg-[var(--followup-accent)]" : "bg-[var(--brand)]")}>
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {followUp ? "Create follow-up" : "Create task"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
