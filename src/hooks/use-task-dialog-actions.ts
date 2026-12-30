"use client"

import { useCallback, useEffect, useMemo, useRef } from "react"
import type { TaskWithRelations } from "@/types/task"
import type { TaskFormData } from "@/components/tasks/task-dialog"
import { taskAction } from "@/lib/task-api"
import { toast } from "@/components/toaster"

/** Outcome of creating a task from the dialog: the dialog stays open on failure. */
export type SaveTaskResult = { ok: true; task: TaskWithRelations } | { ok: false; error: string }

/** POST /api/tasks — never throws; a failure comes back as `{ ok: false, error }`. */
export async function createTaskRequest(data: TaskFormData, extra: Record<string, unknown> = {}): Promise<SaveTaskResult> {
  try {
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...data, ...extra }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      return { ok: false, error: typeof body.error === "string" ? body.error : `Couldn't create the task (${res.status})` }
    }
    return { ok: true, task: (await res.json()) as TaskWithRelations }
  } catch {
    return { ok: false, error: "Couldn't create the task. Check your connection and try again." }
  }
}

export interface TaskDialogActionsOptions {
  /** Closes the dialog (and clears the caller's editing state). */
  close: () => void
  /** Fallback after any change when the specific callback below is absent (e.g. a refetch). */
  refresh?: () => void
  /** Creates the task; default POST /api/tasks with `createExtra`. */
  create?: (data: TaskFormData) => Promise<SaveTaskResult>
  /** Extra fields sent with a new task (e.g. `{ noteId }`). */
  createExtra?: Record<string, unknown>
  onCreated?: (task: TaskWithRelations) => void
  onChanged?: (task: TaskWithRelations) => void
  onRemoved?: (id: string) => void
}

/**
 * The TaskDialog callbacks every screen needs (Tasks, a note's tasks, a
 * project, a person): create (the dialog closes only on success), cancel
 * (archived with reason "cancelled") and "worked on it" (the note is kept).
 * Status toggling stays with each screen (they have their own undo).
 */
export function useTaskDialogActions(options: TaskDialogActionsOptions) {
  // Latest options without re-creating the callbacks on every render.
  const ref = useRef(options)
  useEffect(() => { ref.current = options })

  const onSave = useCallback(async (data: TaskFormData): Promise<SaveTaskResult> => {
    const o = ref.current
    const result = o.create ? await o.create(data) : await createTaskRequest(data, o.createExtra)
    if (result.ok) {
      if (o.onCreated) o.onCreated(result.task)
      else o.refresh?.()
      o.close()
    }
    return result
  }, [])

  const onCancel = useCallback(async (id: string) => {
    const o = ref.current
    const res = await fetch(`/api/tasks/${id}?reason=cancelled`, { method: "DELETE" }).catch(() => null)
    if (!res?.ok) {
      toast({ message: "Couldn't cancel the task. Try again." })
      return
    }
    if (o.onRemoved) o.onRemoved(id)
    else o.refresh?.()
    o.close()
  }, [])

  const onWorkedOn = useCallback(async (id: string, nextDate: string, note?: string, routineMode?: string) => {
    const o = ref.current
    o.close()
    try {
      const updated = (await taskAction(id, "worked_on", { date: nextDate, ...(note && { note }), ...(routineMode && { routineMode }) })) as TaskWithRelations
      // TRK-01: "Shift the rest" also moved the following steps.
      if (o.onChanged && !routineMode) o.onChanged(updated)
      else o.refresh?.()
    } catch (e) {
      toast({ message: e instanceof Error && /track step/.test(e.message) ? e.message : "Couldn't save “worked on it”. Try again." })
      o.refresh?.()
    }
  }, [])

  return useMemo(() => ({ onSave, onCancel, onWorkedOn }), [onSave, onCancel, onWorkedOn])
}
