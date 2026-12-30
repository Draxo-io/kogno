"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import type { TaskWithRelations } from "@/types/task"
import { toast } from "@/components/toaster"
import { TASKS_CHANGED_EVENT } from "@/lib/tasks-changed"
import type { TaskFormData } from "@/components/tasks/task-dialog"
import { taskAction } from "@/lib/task-api"
import { isStarred, localDayString } from "@/lib/follow-ups"
import { createTaskRequest, type SaveTaskResult } from "@/hooks/use-task-dialog-actions"

// One shared, cached copy of the project / people pickers (src/hooks/use-projects.ts, use-people.ts).
export { useProjects, type ProjectOption } from "./use-projects"
export { usePeople, type PersonOption } from "./use-people"

/**
 * GET /api/tasks returns the open tasks and the ones done in the last 14 days.
 * A view that needs the older done ones (the list's "Done" / "All" filter, the
 * search) dispatches this event; useTasks then loads them once and keeps them.
 */
export const TASKS_NEED_DONE_EVENT = "kogno:tasks-need-done"
/** How many older done tasks are loaded on demand (most recent first). */
export const OLDER_DONE_TAKE = 500

// A child's effect runs before its parent's: a request made while the
// listener of the useTasks() above is not registered yet waits here.
let pendingDoneRequest = false

export function requestDoneTasks() {
  if (typeof window === "undefined") return
  pendingDoneRequest = true
  window.dispatchEvent(new Event(TASKS_NEED_DONE_EVENT))
}

/** The base list wins; done tasks only add the ones it doesn't have. */
function mergeDone(base: TaskWithRelations[], done: TaskWithRelations[]) {
  const ids = new Set(base.map((t) => t.id))
  return [...base, ...done.filter((t) => !ids.has(t.id))]
}

/** `url`: another task list (Today asks `/api/tasks?until=<today>`). */
export function useTasks(opts: { url?: string } = {}) {
  const listUrl = opts.url ?? "/api/tasks"
  const [tasks, setTasks] = useState<TaskWithRelations[]>([])
  const [loading, setLoading] = useState(true)
  const wantsDone = useRef(false)

  const fetchDone = useCallback(async (): Promise<TaskWithRelations[]> => {
    const res = await fetch(`/api/tasks?status=DONE&take=${OLDER_DONE_TAKE}`).catch(() => null)
    return res?.ok ? res.json() : []
  }, [])

  const fetchTasks = useCallback(async () => {
    const [res, done] = await Promise.all([
      fetch(listUrl).catch(() => null),
      wantsDone.current ? fetchDone() : Promise.resolve([] as TaskWithRelations[]),
    ])
    if (res?.ok) {
      const base: TaskWithRelations[] = await res.json()
      setTasks(mergeDone(base, done))
    }
    setLoading(false)
  }, [fetchDone, listUrl])

  // Older done tasks, the first time a view asks for them.
  useEffect(() => {
    const onNeedDone = () => {
      pendingDoneRequest = false
      if (wantsDone.current) return
      wantsDone.current = true
      fetchDone().then((done) => setTasks((prev) => mergeDone(prev, done))).catch(() => {})
    }
    window.addEventListener(TASKS_NEED_DONE_EVENT, onNeedDone)
    if (pendingDoneRequest) onNeedDone()
    return () => window.removeEventListener(TASKS_NEED_DONE_EVENT, onNeedDone)
  }, [fetchDone])

  // A routine or track edited from a task dialog moved other tasks too.
  useEffect(() => {
    window.addEventListener(TASKS_CHANGED_EVENT, fetchTasks)
    return () => window.removeEventListener(TASKS_CHANGED_EVENT, fetchTasks)
  }, [fetchTasks])

  useEffect(() => {
    // Fetch tasks immediately — don't wait for routine generation
    fetchTasks()

    // Throttle generate-all: only call once per hour to avoid hammering the DB
    // on every navigation to /tasks. Routines only need to run once per day.
    const THROTTLE_KEY = "kogno_generate_all_last"
    const THROTTLE_MS = 60 * 60 * 1000 // 1 hour
    const last = Number(sessionStorage.getItem(THROTTLE_KEY) ?? 0)
    if (Date.now() - last < THROTTLE_MS) return

    sessionStorage.setItem(THROTTLE_KEY, String(Date.now()))
    // Fire-and-forget: generate routine tasks in background, then silently refresh
    fetch("/api/routines/generate-all", { method: "POST" })
      .then((res) => { if (res.ok) fetchTasks() })
      .catch(() => {})
  }, [fetchTasks])

  const toggleStatus = useCallback(async (id: string, status: "DONE" | "NOT_DONE") => {
    // Optimistic update
    setTasks((prev) =>
      prev.map((t) =>
        t.id === id ? { ...t, status, completedAt: status === "DONE" ? new Date().toISOString() : null } : t
      )
    )

    const res = await fetch(`/api/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    }).catch(() => null)

    if (!res?.ok) fetchTasks() // Rollback on error
  }, [fetchTasks])

  /** Creates a task (the dialog edits existing ones itself). The list gets it only on success. */
  const saveTask = useCallback(async (data: TaskFormData): Promise<SaveTaskResult> => {
    const result = await createTaskRequest(data)
    if (result.ok) setTasks((prev) => [result.task, ...prev])
    return result
  }, [])

  /**
   * Moves a task to another day (drag on the board). `scheduledDate` records
   * a postponement on the server; `dueDate` alone only moves the deadline.
   */
  const rescheduleTask = useCallback(async (id: string, patch: { scheduledDate?: string; dueDate?: string; routineMode?: "skip" | "shift" }) => {
    // Optimistic update
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
    const res = await fetch(`/api/tasks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).catch(() => null)
    if (res?.ok) {
      const updated = await res.json()
      // TRK-01: "Shift the rest" moved the track's following steps too.
      // RTN-02: a routine move can archive or re-make its other tasks.
      if (patch.routineMode) { fetchTasks(); return }
      if (updated._deduplicated) {
        // Server detected this is a stale overdue duplicate of an existing routine task
        // and archived it instead — remove it from local state
        setTasks((prev) => prev.filter((t) => t.id !== id))
      } else {
        // Replace optimistic update with server data (correct ISO format, avoids timezone issues)
        setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
      }
    } else {
      const err = await res?.json().catch(() => null)
      if (typeof err?.error === "string" && /track step/.test(err.error)) toast({ message: err.error })
      fetchTasks() // Rollback on error
    }
  }, [fetchTasks])

  /** Replace (or add) a task with the server's copy. */
  const applyTask = useCallback((task: TaskWithRelations) => {
    setTasks((prev) => (prev.some((t) => t.id === task.id) ? prev.map((t) => (t.id === task.id ? task : t)) : [task, ...prev]))
  }, [])

  const removeTask = useCallback((id: string) => setTasks((prev) => prev.filter((t) => t.id !== id)), [])

  /** The star (important): give it / remove it. */
  const toggleStar = useCallback(async (task: TaskWithRelations) => {
    const today = localDayString()
    const starred = isStarred(task)
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, starredOn: starred ? null : `${today}T00:00:00.000Z` } : t)))
    try {
      applyTask(await taskAction(task.id, starred ? "unstar" : "star", { date: today }) as TaskWithRelations)
    } catch {
      fetchTasks()
    }
  }, [applyTask, fetchTasks])

  /** TSK-22: new hidden order scores, shown at once and saved together. */
  const rerankTasks = useCallback(async (ranks: Record<string, number>) => {
    setTasks((prev) => prev.map((t) => (ranks[t.id] !== undefined ? { ...t, rank: ranks[t.id] } : t)))
    const res = await fetch("/api/tasks/rank", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ranks }) }).catch(() => null)
    if (!res?.ok) fetchTasks()
  }, [fetchTasks])

  return {
    tasks, loading, toggleStatus, saveTask, toggleStar, rerankTasks,
    rescheduleTask, applyTask, removeTask, refetch: fetchTasks,
  }
}
