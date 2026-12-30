"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { DateInput } from "@/components/ui/date-input"
import { Check, Mail, MessageCircle, MoreHorizontal, Plus, Moon } from "lucide-react"
import { cn } from "@/lib/utils"
import { dayOf, lateDays, localDayString, mailtoUrl, nudgeText, whatsappUrl } from "@/lib/follow-ups"
import { isNoopPlan, revertPlan, taskSnapshot, type TaskSnapshot } from "@/lib/task-snapshot"
import { fetchHistory, patchTask, taskAction } from "@/lib/task-api"
import { toast } from "@/components/toaster"
import type { TaskWithRelations } from "@/types/task"
import { DialogFooterActions, QuickDatesPopover, WhatNowButton, WhatNowPanel } from "./task-bits"
import { PeoplePicker, ProjectPicker, type PickerPerson, type PickerProject } from "./task-pickers"
import { TaskComments } from "./task-comments"

/**
 * The follow-up detail (acompanhamentos-v6, "O detalhe do acompanhamento"):
 * who is to deliver it and how late it is, their deadline, when to remind me,
 * project and where it was agreed; the history; Cancel follow-up and Convert
 * to my task in the ⋯ menu. Saves itself, like the task dialog (TSK-13).
 *
 * TSK-16 — same shape as the task dialog: the state actions (✓ Delivered ·
 * Moon Snooze ▾ · Nudge, plus Email and + Create follow-up) sit in a "What
 * now?" block at the end of the body, and the footer is only Cancel / OK.
 * Cancel reverts the autosaved fields to the snapshot taken when the dialog
 * opened; OK (like ✕ and Esc) just closes. A "What now?" action is immediate
 * and announces itself with an undo toast.
 */

const fmt = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

interface FollowUpDialogProps {
  open: boolean
  onClose: () => void
  task: TaskWithRelations
  projects: PickerProject[]
  people: PickerPerson[]
  onChanged: (task: TaskWithRelations) => void
  /** The checkbox / Delivered: the parent marks it done (with its undo toast). */
  onToggleStatus?: (id: string, currentStatus: string) => void
  onRemoved?: (id: string) => void
  onCancel?: (id: string) => void
  onCreated?: (task: TaskWithRelations) => void
}

export function FollowUpDialog({ open, onClose, task, projects, people, onChanged, onToggleStatus, onRemoved, onCancel, onCreated }: FollowUpDialogProps) {
  const today = localDayString()
  const [title, setTitle] = useState(task.title)
  const [history, setHistory] = useState<{ at: string; label: string }[]>([])
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle")
  const [notice, setNotice] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const busy = useRef(false)
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const pending = useRef<Record<string, string>>({})
  // TSK-16: what the follow-up looked like when the dialog opened.
  const snapshot = useRef<TaskSnapshot | null>(null)
  // Every write (autosave, action, revert) runs after the previous one.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(fn, fn)
    queue.current = run.catch(() => undefined)
    return run
  }

  const seeded = useRef<string | null>(null)
  useEffect(() => {
    if (!open) { seeded.current = null; snapshot.current = null; return }
    if (seeded.current === task.id) return
    seeded.current = task.id
    snapshot.current = taskSnapshot(task)
    setTitle(task.title)
    setNotice(null)
    setMenuOpen(false)
    setState("idle")
    setReverting(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `today` is stable for the life of the dialog
  }, [open, task])

  const reloadHistory = useCallback(() => { fetchHistory(task.id).then(setHistory).catch(() => {}) }, [task.id])
  useEffect(() => { if (open) reloadHistory() }, [open, reloadHistory, task.updatedAt])

  const save = (patch: Record<string, unknown>) => {
    setState("saving")
    return serial(async () => {
      try { onChanged(await patchTask(task.id, patch)); setState("saved") } catch { setState("error") }
    })
  }
  const saveLater = (field: "title" | "description", value: string) => {
    pending.current[field] = value
    clearTimeout(timers.current[field])
    timers.current[field] = setTimeout(() => flush(), 800)
  }
  const flush = () => {
    const patch: Record<string, unknown> = {}
    for (const [f, v] of Object.entries(pending.current)) {
      clearTimeout(timers.current[f])
      if (f === "title" && !v.trim()) continue
      patch[f] = f === "title" ? v.trim() : v
    }
    pending.current = {}
    if (Object.keys(patch).length) save(patch)
  }
  /** ✕ / Esc / OK: flush what is pending and close. Nothing is undone. */
  const close = () => { flush(); onClose() }

  /** TSK-16 Cancel: the fields go back to the snapshot in one PATCH. */
  const cancelEdits = async () => {
    for (const key of Object.keys(pending.current)) clearTimeout(timers.current[key])
    pending.current = {}
    const before = snapshot.current
    const plan = before ? revertPlan(before, taskSnapshot(task, { title })) : { patch: null, starAction: null }
    if (!before || isNoopPlan(plan)) { onClose(); return }
    setReverting(true)
    setState("saving")
    await serial(async () => {
      try {
        if (plan.patch) onChanged(await patchTask(task.id, plan.patch))
        toast({ message: "Changes reverted" })
      } catch {
        toast({ message: "Couldn't revert the changes. Try again." })
      }
    })
    setReverting(false)
    onClose()
  }

  const act = async (fn: () => Promise<unknown>, after?: (res: unknown) => void) => {
    if (busy.current) return
    busy.current = true
    setState("saving")
    try {
      const res = await serial(fn)
      if (res && typeof res === "object" && "id" in res) onChanged(res as TaskWithRelations)
      after?.(res)
      setState("saved")
    } catch {
      setState("error")
    } finally {
      busy.current = false
    }
  }

  const person = task.assignee
  const name = person?.name ?? "Someone"
  const first = name.split(/\s+/)[0]
  const due = dayOf(task.dueDate) ?? ""
  const remind = dayOf(task.scheduledDate) ?? ""
  const late = task.status === "DONE" ? 0 : lateDays(task, today)
  const text = nudgeText(name, task.title, due || null)
  const wa = whatsappUrl(person?.phone, text)
  const mail = mailtoUrl(person?.email, task.title, text)
  const isDone = task.status === "DONE"

  const nudge = (channel: "whatsapp" | "email", url: string) => {
    window.open(url, "_blank", "noopener,noreferrer")
    act(() => taskAction(task.id, "nudge", { channel }), () => { setNotice(`Nudge recorded. Reminding you again in 3 days.`); reloadHistory() })
  }

  /** A snooze is immediate: the toast's Undo puts the reminder day back. */
  const snoozeToast = (day: string) => {
    const previous = remind
    toast({
      message: `Snoozed · ${fmt(day)}`,
      actions: [{
        label: "Undo",
        onClick: async () => {
          try { onChanged(await patchTask(task.id, { scheduledDate: previous || null })) }
          catch { toast({ message: "Couldn't undo. Try again." }) }
        },
      }],
    })
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && close()}>
      <DialogContent className="gap-0 p-0 grid-cols-[minmax(0,1fr)] overflow-x-hidden sm:max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto" aria-describedby={undefined} showCloseButton={false} data-testid="follow-up-dialog">
        <div className="flex items-start gap-2.5 px-4 pb-1.5 pt-4">
          <button type="button" aria-label={isDone ? "Mark as not delivered" : "Mark as delivered"}
            onClick={() => { flush(); onToggleStatus?.(task.id, task.status); if (!isDone) onClose() }}
            className={cn("mt-[5px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px]", isDone ? "border-[var(--followup-accent)] bg-[var(--followup-accent)] text-white" : "border-dashed border-[var(--card-check)]")}>
            {isDone && <Check className="h-3 w-3" />}
          </button>
          <DialogTitle className="sr-only">{task.title}</DialogTitle>
          <textarea aria-label="Title" value={title} rows={1}
            onChange={(e) => { setTitle(e.target.value); saveLater("title", e.target.value) }}
            onBlur={flush}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLTextAreaElement).blur() } }}
            className="field-sizing-content min-h-[28px] w-0 min-w-0 flex-1 resize-none [overflow-wrap:anywhere] bg-transparent text-[17px] font-semibold leading-snug text-[var(--ink)] outline-none" />
          <div className="relative flex shrink-0 items-center gap-0.5 pt-0.5">
            <span className="mr-1 text-[11px] text-[var(--ink-faint)]" aria-live="polite">
              {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : state === "error" ? <span className="text-[var(--danger)]">Couldn&apos;t save</span> : ""}
            </span>
            <button type="button" aria-label="More" onClick={() => setMenuOpen((v) => !v)} className="rounded-md p-1 text-[var(--ink-faint)] hover:bg-[var(--shell-hover)] hover:text-[var(--ink)]"><MoreHorizontal className="h-4 w-4" /></button>
            <button type="button" aria-label="Close" onClick={close} className="rounded-md p-1 text-[18px] leading-none text-[var(--ink-faint)] hover:bg-[var(--shell-hover)] hover:text-[var(--ink)]">×</button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 top-full z-50 mt-1 w-48 rounded-lg border border-[var(--shell-line-strong)] bg-[var(--card-bg)] p-1 shadow-[var(--card-shadow-drag)]">
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); act(() => taskAction(task.id, "convert")) }} className="w-full rounded-md px-2 py-1.5 text-left text-[12.5px] text-[var(--ink)] hover:bg-[var(--shell-hover)]">Convert to my task</button>
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); cancelFollowUp() }} className="w-full rounded-md px-2 py-1.5 text-left text-[12.5px] text-[var(--danger)] hover:bg-[var(--shell-hover)]">Cancel follow-up</button>
              </div>
            )}
          </div>
        </div>

        <p className="px-4 pb-3 pl-[46px] text-[12.5px] text-[var(--ink-muted)]" data-testid="follow-up-sub">
          ⏳ <b className="font-semibold text-[var(--ink-soft)]">{name}</b> is to deliver it
          {due && <> · until {fmt(due)}</>}
          {late > 0 && <span className="text-[var(--danger)]"> · {late} day{late === 1 ? "" : "s"} late</span>}
          {isDone && <span className="text-[var(--worked)]"> · delivered</span>}
          {(task.nudgeCount ?? 0) > 0 && <> · nudged {task.nudgeCount}×</>}
        </p>

        <div className="grid grid-cols-[110px_minmax(0,1fr)] items-start gap-x-2.5 gap-y-2.5 px-4 pb-3">
          <span className="pt-1 text-[12.5px] text-[var(--ink-muted)]">Their deadline</span>
          <DateInput aria-label="Their deadline" value={due} onChange={(v) => save({ dueDate: v || null })} className="h-7 w-[150px] text-[12.5px] md:text-[12.5px]" />
          <span className="pt-1 text-[12.5px] text-[var(--ink-muted)]">Remind me</span>
          <DateInput aria-label="Remind me" value={remind} onChange={(v) => v && save({ scheduledDate: v, action: "snooze" })} className="h-7 w-[150px] text-[12.5px] md:text-[12.5px]" />
          <span className="pt-1 text-[12.5px] text-[var(--ink-muted)]">Project</span>
          <ProjectPicker projects={projects} selected={task.projects.map((p) => p.projectId)} onChange={(ids) => save({ projectIds: ids })} />
          <span className="pt-1 text-[12.5px] text-[var(--ink-muted)]">Involved</span>
          <PeoplePicker people={people} selected={task.people.map((p) => p.personId).filter((id) => id !== task.assigneePersonId)} exclude={task.assigneePersonId ? [task.assigneePersonId] : []} onChange={(ids) => save({ personIds: ids })} />
          {task.agreedInNote && (
            <>
              <span className="pt-1 text-[12.5px] text-[var(--ink-muted)]">Agreed in</span>
              <a href={`/notes/${task.agreedInNote.id}`} className="w-fit rounded-[5px] bg-[var(--chip-solid)] px-2 py-[2px] text-[12px] text-[var(--ink-soft)] hover:text-[var(--ink)]">📝 {task.agreedInNote.title}</a>
            </>
          )}
        </div>

        {/* TSK-20: dated comments instead of a description */}
        <TaskComments task={task} open={open} onChanged={onChanged} />

        {history.length > 0 && (
          <div className="mx-4 mb-3 rounded-[10px] border border-[var(--shell-line)] px-3 py-2.5">
            <h4 className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-muted)]">History</h4>
            <ul className="space-y-0.5 text-[12px] leading-relaxed text-[var(--ink-muted)]" data-testid="follow-up-history">
              {history.map((h, i) => (
                <li key={`${h.at}-${i}`}><span className="tabular-nums text-[var(--ink-faint)]">{new Date(h.at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span> · {h.label}</li>
              ))}
            </ul>
          </div>
        )}

        {/* TSK-16 "What now?": the state actions, in the body, before the footer */}
        {!isDone && (
          <WhatNowPanel
            extra={
              <>
                <WhatNowButton tone="neutral" className="flex-none px-2.5 py-1.5 text-[12px]" disabled={!mail} title={mail ? `Opens your mail app with: ${text}` : `No email for ${first}`} onClick={() => mail && nudge("email", mail)}>
                  <Mail className="h-3 w-3" /> Email
                </WhatNowButton>
                <WhatNowButton tone="neutral" className="flex-none px-2.5 py-1.5 text-[12px]" onClick={() => act(() => taskAction(task.id, "follow_up_task"), (res) => {
                  const created = (res as { task?: TaskWithRelations }).task
                  if (created) onCreated?.(created)
                  setNotice(`Added to today: "${created?.title ?? "Follow up"}".`)
                  reloadHistory()
                })}>
                  <Plus className="h-3 w-3" /> Create follow-up
                </WhatNowButton>
              </>
            }
            note={notice ?? <>These apply right away. Snooze gives {first} more time; Create follow-up adds a <b>task of yours</b> for today, linked to this one. &ldquo;Discard changes&rdquo; below only undoes the fields.</>}
          >
            <WhatNowButton tone="complete" onClick={() => { flush(); onToggleStatus?.(task.id, task.status); onClose() }}>
              <Check className="h-3.5 w-3.5" /> Delivered
            </WhatNowButton>
            <span className="relative flex flex-1">
              <WhatNowButton tone="postpone" onClick={(e) => { setAnchor(e.currentTarget); setSnoozeOpen((v) => !v) }}>
                <Moon className="h-3 w-3" /> Snooze ▾
              </WhatNowButton>
              {snoozeOpen && (
                <QuickDatesPopover anchor={anchor} side="top" snooze title="Remind me again" onClose={() => setSnoozeOpen(false)}
                  onPick={(day) => {
                    snoozeToast(day)
                    act(() => taskAction(task.id, "snooze", { date: day }), () => { setNotice(`Snoozed until ${fmt(day)}.`); reloadHistory() })
                  }} />
              )}
            </span>
            <WhatNowButton tone="neutral" disabled={!wa} title={wa ? `Opens WhatsApp with: ${text}` : `No phone number for ${first}`} onClick={() => wa && nudge("whatsapp", wa)}>
              <MessageCircle className="h-3 w-3" /> Nudge on WhatsApp
            </WhatNowButton>
          </WhatNowPanel>
        )}

        {/* TSK-16 footer: Cancel (revert) · OK (just closes) */}
        <DialogFooterActions busy={reverting} onCancel={cancelEdits} onOk={close} />
      </DialogContent>
    </Dialog>
  )

  function cancelFollowUp() {
    flush()
    if (onCancel) { onCancel(task.id); onClose(); return }
    act(() => taskAction(task.id, "cancel"), () => { onRemoved?.(task.id); onClose() })
  }
}
