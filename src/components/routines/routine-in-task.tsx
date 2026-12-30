"use client"

import { useEffect, useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { toast } from "@/components/toaster"
import { announceTasksChanged } from "@/lib/tasks-changed"
import { repeatLabel, RoutineRecurrenceFields, defaultRoutineForm, type RoutineFormData } from "./routines-list"

interface RoutineRow {
  id: string
  title: string
  status: "ACTIVE" | "PAUSED" | "ARCHIVED"
  repeatType: RoutineFormData["repeatType"] | "WEEKDAY"
  repeatInterval: number | null
  repeatDays: number[] | null
  repeatMonthBy: RoutineFormData["repeatMonthBy"] | null
  repeatFrom?: RoutineFormData["repeatFrom"]
  startDate: string
  endDate: string | null
}

const day = (v: string | null | undefined) => (v ? v.slice(0, 10) : "")
const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })

function formOf(r: RoutineRow): RoutineFormData {
  return {
    ...defaultRoutineForm(day(r.startDate)),
    title: r.title,
    repeatType: r.repeatType === "WEEKDAY" ? "WEEKLY" : r.repeatType,
    repeatInterval: r.repeatInterval ?? 1,
    repeatDays: r.repeatType === "WEEKDAY" ? [1, 2, 3, 4, 5] : r.repeatDays ?? [],
    repeatMonthBy: r.repeatMonthBy ?? "DAY_OF_MONTH",
    repeatFrom: r.repeatFrom === "COMPLETION" ? "COMPLETION" : "SCHEDULE",
    startDate: day(r.startDate),
    endDate: day(r.endDate),
  }
}

/**
 * The routine behind a recurring task, inside the task dialog: "↻ Every week
 * on Tue · since 30 Mar · Edit". Edit opens the same recurrence fields as the
 * Routines page; saving applies from the next task on (the server re-makes
 * the coming ones), so the dialog closes and the board refetches.
 * Keep in step with src/components/routines/routine-detail.tsx (CLAUDE.md).
 */
export function RoutineInTask({ routineId, onSaved }: { routineId: string; onSaved: () => void }) {
  const [routine, setRoutine] = useState<RoutineRow | null>(null)
  const [form, setForm] = useState<RoutineFormData | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/routines/${encodeURIComponent(routineId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((r: RoutineRow | null) => { if (alive) setRoutine(r) })
      .catch(() => {})
    return () => { alive = false }
  }, [routineId])

  if (!routine) return <span className="text-[12.5px] text-[var(--ink-faint)]">↻ Recurring</span>

  const summary = repeatLabel(routine.repeatType, routine.repeatDays ?? [], routine.repeatInterval ?? 1, routine.repeatMonthBy, day(routine.startDate), routine.repeatFrom)
  const save = async (body: Record<string, unknown>, message: string) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      const res = await fetch(`/api/routines/${encodeURIComponent(routineId)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error()
      toast({ message })
      // The server re-makes the coming tasks in the background.
      setTimeout(announceTasksChanged, 1500)
      onSaved()
    } catch {
      toast({ message: "Couldn't save the routine. Try again." })
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  if (!form) {
    return (
      <span className="flex flex-wrap items-center gap-x-2 text-[12.5px]" data-testid="task-routine">
        <span className="text-[var(--ink-soft)]">↻ {summary}{routine.status === "PAUSED" ? " · paused" : ""} · since {fmt(day(routine.startDate))}{routine.endDate ? ` · until ${fmt(day(routine.endDate))}` : ""}</span>
        <button type="button" data-testid="task-routine-edit" onClick={() => setForm(formOf(routine))} className="text-[var(--brand)] hover:underline">Edit</button>
      </span>
    )
  }

  const before = formOf(routine)
  const recurrence = (["repeatType", "repeatInterval", "repeatMonthBy", "repeatFrom"] as const).some((k) => form[k] !== before[k])
    || form.repeatDays.slice().sort().join() !== before.repeatDays.slice().sort().join()
  const changes = {
    ...(form.title.trim() && form.title.trim() !== before.title && { title: form.title.trim() }),
    ...(form.endDate !== before.endDate && { endDate: form.endDate || null }),
    ...(recurrence && {
      repeatType: form.repeatType,
      repeatInterval: form.repeatInterval,
      repeatDays: form.repeatType === "WEEKLY" ? form.repeatDays : [],
      repeatMonthBy: form.repeatType === "MONTHLY" ? form.repeatMonthBy : null,
      repeatFrom: form.repeatFrom,
    }),
  }
  const invalid = form.repeatType === "WEEKLY" && form.repeatDays.length === 0
  return (
    <div data-testid="task-routine-editor" className="grid gap-3 rounded-[11px] border border-[var(--brand)]/25 bg-[var(--brand-tint)] px-3 py-3">
      <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--brand)]">Routine · {routine.title}</span>
      <RoutineRecurrenceFields form={form} setForm={setForm as React.Dispatch<React.SetStateAction<RoutineFormData>>} />
      <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-muted)]">Ends
        <DateInput aria-label="Routine end" value={form.endDate} onChange={(v) => setForm({ ...form, endDate: v })} className="h-8 w-[150px] text-[12.5px] md:text-[12.5px]" />
        {!form.endDate && <span className="text-[var(--ink-faint)]">never</span>}
      </label>
      <label className="flex items-center gap-2 text-[12.5px] text-[var(--ink-muted)]">Title
        <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="h-8 flex-1 text-[13px]" />
      </label>
      <p className="text-[11.5px] text-[var(--ink-muted)]">
        Applies from the next task on: the ones already made for the coming days move to the new days; finished ones stay as they were.
        {recurrence ? " This task may be replaced by the new schedule." : ""}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" disabled={saving} data-testid="task-routine-stop"
          onClick={() => save({ status: routine.status === "PAUSED" ? "ACTIVE" : "PAUSED" }, routine.status === "PAUSED" ? "Routine resumed" : "Routine paused: no new tasks")}
          className="text-[12.5px] text-[var(--danger)] hover:underline">
          {routine.status === "PAUSED" ? "Resume repeating" : "Stop repeating"}
        </button>
        <span className="flex gap-2">
          <button type="button" onClick={() => setForm(null)} className="rounded-md border border-[var(--shell-line)] px-2.5 py-1 text-[12.5px] text-[var(--ink-muted)]">Cancel</button>
          <button type="button" data-testid="task-routine-save" disabled={saving || invalid || !Object.keys(changes).length}
            onClick={() => save(changes, "Routine saved")}
            className="rounded-md bg-[var(--brand)] px-2.5 py-1 text-[12.5px] font-medium text-white disabled:opacity-50">Save routine</button>
        </span>
      </div>
    </div>
  )
}
