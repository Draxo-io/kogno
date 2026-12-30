"use client"

import { useState, useMemo, useRef, useEffect, useCallback } from "react"
import { useProjectLabelMode, setProjectLabelMode, type ProjectLabelMode } from "@/hooks/use-project-label-mode"
import { useDayChange } from "@/hooks/use-day-change"
import { Plus, LayoutGrid, Columns3, Check, RotateCcw, X, Search, Hourglass } from "lucide-react"
import { KanbanBoard } from "./kanban-board"
import { useFocusLabels } from "@/components/focus/use-focus-labels"
import { TaskGrid } from "./task-grid"
import { TaskDialog } from "./task-dialog"
import { ReviewOverdue, overdueTasks } from "./review-overdue"
import { QuickTaskStrip } from "./quick-task-strip"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { useTasks, useProjects, usePeople } from "@/hooks/use-tasks"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import { boardDay, isFollowUp, isStarred, localDayString, type DateMode } from "@/lib/follow-ups"
import { normalizeSearch } from "@/lib/utils"
import type { TaskWithRelations } from "@/types/task"
import { TASKS_CHANGED_EVENT } from "@/components/quick-capture"

const UNDO_DELAY = 5000
type UndoEntry = { timeoutId: ReturnType<typeof setTimeout>; title: string }
const SHOW_FOLLOW_UPS_KEY = "kogno_show_follow_ups"

/** TSK-03: title, comments (TSK-20), project names and people (linked or the follow-up's person). */
export function matchesSearch(task: TaskWithRelations, query: string): boolean {
  const q = normalizeSearch(query.trim())
  if (!q) return true
  const hay = [
    task.title, ...(task.comments ?? []).map((c) => c.text),
    ...task.projects.flatMap((p) => [p.project.name, p.project.parent?.name ?? ""]),
    ...task.people.map((p) => p.person.name),
    task.assignee?.name ?? "",
  ].map(normalizeSearch).join(" \u0000 ")
  return q.split(/\s+/).every((word) => hay.includes(word))
}

// Mockup spec:
//   topbar: height 58px, padding 0 28px, border-bottom rgba(0,0,0,0.07)
//   page-title: font-size 17px, font-weight 500, letter-spacing -0.02em, color #18181b
//   btn-primary: bg #6366f1, color white, shadow violet, radius 7px, 13px/500
//   filter-bar: padding 10px 28px, border-bottom rgba(0,0,0,0.07), gap 6px
//   filter-tab: padding 4px 12px, radius 20px, 12.5px/500, color #71717a

export function TasksView() {
  const {
    tasks, loading, toggleStatus, saveTask, toggleStar,
    rescheduleTask, rerankTasks, applyTask, removeTask, refetch,
  } = useTasks()
  // When midnight passes with the board open, today's column must become
  // yesterday's: refetch and rebuild the columns around the new date.
  const day = useDayChange()
  const projects = useProjects()
  const people = usePeople()
  const today = localDayString()

  const [view, setView] = useState<"kanban" | "grid">("kanban")
  const [dateMode, setDateMode] = useState<DateMode>("scheduledDate")
  const projectLabelMode = useProjectLabelMode()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskWithRelations | null>(null)
  const [newTaskDate, setNewTaskDate] = useState<string | undefined>(undefined)
  const [newMode, setNewMode] = useState<"task" | "followup">("task")
  const [pendingUndo, setPendingUndo] = useState<Map<string, UndoEntry>>(new Map())
  const [showFollowUps, setShowFollowUps] = useState(() => {
    try { return typeof window === "undefined" || localStorage.getItem(SHOW_FOLLOW_UPS_KEY) !== "0" } catch { return true }
  })
  const [starOnly, setStarOnly] = useState(false)
  const [query, setQuery] = useState("")
  const [reviewOpen, setReviewOpen] = useState(false)
  const [deliveredAsk, setDeliveredAsk] = useState<NonNullable<TaskWithRelations["followUpOf"]> | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const toggleFollowUps = () => {
    setShowFollowUps((v) => {
      try { localStorage.setItem(SHOW_FOLLOW_UPS_KEY, v ? "0" : "1") } catch { /* private mode */ }
      return !v
    })
  }

  const firstDay = useRef(day)
  useEffect(() => {
    if (firstDay.current === day) return
    firstDay.current = day
    refetch()
  }, [day, refetch])

  // A task captured from the mobile + sheet shows up without a reload.
  useEffect(() => {
    window.addEventListener(TASKS_CHANGED_EVENT, refetch)
    return () => window.removeEventListener(TASKS_CHANGED_EVENT, refetch)
  }, [refetch])

  // TSK-03: "/" focuses the search (when not already typing somewhere).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // /tasks?task=<id> (links from people, notes, the assistant) opens that
  // task's dialog once the list has loaded, then drops the parameter so a
  // refresh doesn't reopen it.
  const deepLinkHandled = useRef(false)
  useEffect(() => {
    if (deepLinkHandled.current || loading) return
    const id = new URLSearchParams(window.location.search).get("task")
    if (!id) { deepLinkHandled.current = true; return }
    deepLinkHandled.current = true
    const open = (task: TaskWithRelations) => { setEditingTask(task); setDialogOpen(true) }
    const found = tasks.find((t) => t.id === id)
    if (found) open(found)
    else fetch(`/api/tasks/${id}`).then((r) => (r.ok ? r.json() : null)).then((t) => { if (t) open(t) }).catch(() => {})
    window.history.replaceState(null, "", window.location.pathname)
  }, [loading, tasks])

  // Stable card handlers (TaskCard is memoised): read the list through a ref.
  const tasksRef = useRef(tasks)
  useEffect(() => { tasksRef.current = tasks }, [tasks])

  const handleToggleStatus = useCallback((id: string, status: "DONE" | "NOT_DONE") => {
    if (status === "DONE") {
      const task = tasksRef.current.find((t) => t.id === id)
      const title = task?.title ?? "Task"
      const timeoutId = setTimeout(() => {
        toggleStatus(id, "DONE")
        setPendingUndo((prev) => { const next = new Map(prev); next.delete(id); return next })
      }, UNDO_DELAY)
      setPendingUndo((prev) => new Map(prev).set(id, { timeoutId, title }))
      // Completing a task that chased a follow-up: "Has <person> delivered?" (spec 2.1b)
      if (task?.followUpOf && task.followUpOf.status !== "DONE" && task.followUpOf.assigneePersonId) setDeliveredAsk(task.followUpOf)
    } else {
      toggleStatus(id, status)
    }
  }, [toggleStatus])

  const handleUndo = (id: string) => {
    const entry = pendingUndo.get(id)
    if (!entry) return
    clearTimeout(entry.timeoutId)
    setPendingUndo((prev) => { const next = new Map(prev); next.delete(id); return next })
  }

  const dismissUndo = (id: string) => {
    const entry = pendingUndo.get(id)
    if (!entry) return
    clearTimeout(entry.timeoutId)
    toggleStatus(id, "DONE")
    setPendingUndo((prev) => { const next = new Map(prev); next.delete(id); return next })
  }

  const visible = useMemo(
    () => tasks.filter((t) => !pendingUndo.has(t.id) && (showFollowUps || !isFollowUp(t))),
    [tasks, pendingUndo, showFollowUps],
  )

  const focusLabels = useFocusLabels()
  const boardTasks = useMemo(() => visible.filter((t) => {
    if (t.status !== "NOT_DONE") return false
    if (starOnly && !isStarred(t)) return false
    return true
  }), [visible, starOnly])

  // Header counter: "★ Today: done/starred" (today's and overdue ones, and those done today).
  const stars = useMemo(() => {
    const starred = tasks.filter((t) => {
      if (isFollowUp(t) || !isStarred(t)) return false
      if (t.status === "DONE") return !!t.completedAt && localDayString(new Date(t.completedAt)) === today
      const d = boardDay(t)
      return !!d && d <= today
    })
    return { total: starred.length, done: starred.filter((t) => t.status === "DONE" || pendingUndo.has(t.id)).length }
  }, [tasks, today, pendingUndo])
  const openFollowUps = useMemo(() => tasks.filter((t) => isFollowUp(t) && t.status !== "DONE").length, [tasks])

  const searching = query.trim().length > 0
  const searchResults = useMemo(() => (searching ? visible.filter((t) => matchesSearch(t, query)) : []), [visible, query, searching])
  // The same "overdue" as the board's column, in the board's date mode.
  const overdue = useMemo(() => overdueTasks(boardTasks, today, dateMode), [boardTasks, today, dateMode])

  const openNew = useCallback((mode: "task" | "followup", date?: string) => {
    setEditingTask(null)
    setNewMode(mode)
    setNewTaskDate(date)
    setDialogOpen(true)
  }, [])
  const openNewTask = useCallback((date?: string) => openNew("task", date), [openNew])
  const openReview = useCallback(() => setReviewOpen(true), [])
  const openTask = useCallback((task: TaskWithRelations) => { setEditingTask(task); setDialogOpen(true) }, [])
  const closeDialog = useCallback(() => { setDialogOpen(false); setEditingTask(null); setNewTaskDate(undefined) }, [])

  // Create (closes only on success), cancel and "worked on it" (with its note).
  const dialogActions = useTaskDialogActions({
    close: closeDialog, create: saveTask, onCreated: applyTask, onChanged: applyTask, onRemoved: removeTask, refresh: refetch,
  })

  const quickCreate = async (payload: Record<string, unknown>) => {
    const res = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
    if (!res.ok) return false
    applyTask(await res.json())
    return true
  }

  // Worked on it / postpone live in the dialog; the card only offers the star (today's column).
  const cardActions = useMemo(() => ({ onToggleStar: toggleStar }), [toggleStar])

  if (loading) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Loading tasks...</div>
  }

  const pill = (active: boolean): React.CSSProperties => ({
    padding: "4px 12px", borderRadius: "20px",
    fontSize: "12.5px", fontWeight: 500, cursor: "pointer",
    transition: "all 0.15s", fontFamily: "inherit", border: "1px solid transparent",
    background: active ? "var(--card-bg)" : "transparent",
    color: active ? "var(--ink)" : "var(--ink-muted)",
    borderColor: active ? "var(--shell-line-strong)" : "transparent",
    boxShadow: active ? "var(--card-shadow)" : "none",
  })

  return (
    <div style={{ display: "flex", height: "100%", flexDirection: "column" }}>

      {/* ── TOPBAR ── height 58px, padding 0 28px */}
      <div className="px-4 md:px-7" style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px",
        height: "58px", flexShrink: 0,
        borderBottom: "1px solid var(--shell-line)", background: "var(--shell-topbar)",
      }}>
        <div className="flex min-w-0 items-center gap-3">
          <h1 style={{ fontSize: "17px", fontWeight: 500, letterSpacing: "-0.02em", color: "var(--ink)", lineHeight: 1 }}>
            Tasks
          </h1>
          {/* TSK-12 counter (C3): click = only the starred tasks */}
          {stars.total > 0 && (
            <button type="button" onClick={() => setStarOnly((v) => !v)} aria-pressed={starOnly}
              title={starOnly ? "Show every task" : "Show only the starred tasks"}
              data-testid="star-counter"
              className="whitespace-nowrap rounded-full border px-2 py-[3px] text-[12px] font-medium transition-colors"
              style={{ borderColor: starOnly ? "var(--star-border)" : "var(--shell-line-strong)", background: starOnly ? "var(--postponed-tint)" : "transparent", color: "var(--ink)" }}>
              <span style={{ color: "var(--star)" }}>★</span> Today: {stars.done}/{stars.total}
            </button>
          )}
          {openFollowUps > 0 && (
            <span className="whitespace-nowrap text-[12px] text-[var(--ink-faint)] md:hidden" title="Open follow-ups">⏳{openFollowUps}</span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          {/* TSK-03 search: results as a list; Esc clears; "/" focuses */}
          <div className="relative hidden md:block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-faint)]" />
            <input
              ref={searchRef}
              type="search"
              aria-label="Search tasks"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); (e.target as HTMLInputElement).blur() } }}
              placeholder="Search tasks  /"
              className="h-8 w-[200px] rounded-[7px] border border-[var(--shell-line-strong)] bg-transparent pl-8 pr-2 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus:w-[260px] focus:border-[var(--brand)] transition-[width]"
            />
          </div>

          {/* View toggle */}
          <div style={{ display: "flex", border: "1px solid var(--shell-line-strong)", borderRadius: "7px", overflow: "hidden" }}>
            {(["kanban", "grid"] as const).map((v) => (
              <button
                key={v}
                aria-label={v === "kanban" ? "Kanban" : "List"}
                onClick={() => setView(v)}
                style={{
                  padding: "5px 8px", background: view === v ? "var(--shell-pressed)" : "transparent",
                  border: "none", cursor: "pointer", display: "flex", alignItems: "center",
                  color: "var(--ink-muted)", transition: "background 0.15s",
                }}
              >
                {v === "kanban" ? <Columns3 style={{ width: "14px", height: "14px" }} /> : <LayoutGrid style={{ width: "14px", height: "14px" }} />}
              </button>
            ))}
          </div>

          <button
            onClick={() => openNew("followup")}
            className="hidden items-center gap-1.5 rounded-[7px] border border-[var(--shell-line-strong)] px-3 py-[6px] text-[13px] font-medium text-[var(--ink)] transition-colors hover:bg-[var(--shell-hover)] md:inline-flex"
          >
            <Hourglass className="h-3.5 w-3.5 text-[var(--followup-accent)]" /> Follow-up
          </button>
          <button
            onClick={() => openNew("task")}
            style={{
              display: "inline-flex", alignItems: "center", gap: "6px",
              padding: "6px 12px", borderRadius: "7px", border: "none",
              background: "var(--brand)", color: "white",
              fontSize: "13px", fontWeight: 500, cursor: "pointer",
              boxShadow: "var(--brand-shadow)",
              transition: "all 0.15s", fontFamily: "inherit",
            }}
            className="hover:!bg-[var(--brand-hover)] hover:-translate-y-px"
          >
            <Plus style={{ width: "14px", height: "14px" }} />
            Task
          </button>
        </div>
      </div>

      {/* ── QUICK TASK (TSK-04 c) — full width under the header ── */}
      <QuickTaskStrip projects={projects} people={people} onCreate={quickCreate} />

      {/* ── FILTER BAR ── */}
      <div className="flex-wrap px-4 md:px-7" style={{
        display: "flex", alignItems: "center", gap: "6px",
        paddingTop: "10px", paddingBottom: "10px", flexShrink: 0,
        borderBottom: "1px solid var(--shell-line)",
      }}>
        {/* Search on phones */}
        <div className="relative w-full md:hidden">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ink-faint)]" />
          <input type="search" aria-label="Search tasks" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tasks"
            className="h-9 w-full rounded-[9px] border border-[var(--shell-line-strong)] bg-[var(--card-bg)] pl-8 pr-2 text-[16px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)]" />
        </div>

        {(["scheduledDate", "dueDate"] as DateMode[]).map((mode) => (
          <button key={mode} onClick={() => setDateMode(mode)} style={pill(dateMode === mode)}>
            {mode === "scheduledDate" ? "Scheduled for" : "Due date"}
          </button>
        ))}

        {/* Show follow-ups (spec 2.1b: the switch that keeps the board from filling up) */}
        <button type="button" onClick={toggleFollowUps} aria-pressed={showFollowUps} style={pill(showFollowUps)} title="Things other people are to deliver to you">
          ⏳ Follow-ups{openFollowUps > 0 ? ` ${openFollowUps}` : ""}
        </button>

        {/* Project label style — grouped by parent (default) or full path */}
        {view === "kanban" && !searching && (
          <div role="group" aria-label="Project labels" className="hidden md:flex" style={{ marginLeft: "auto", alignItems: "center", gap: "2px" }}>
            <span style={{ fontSize: "11.5px", color: "var(--ink-faint)", marginRight: "4px" }}>Projects</span>
            {([["grouped", "Grouped"], ["path", "Full path"]] as [ProjectLabelMode, string][]).map(([mode, label]) => {
              const active = projectLabelMode === mode
              return (
                <button
                  key={mode}
                  onClick={() => setProjectLabelMode(mode)}
                  aria-pressed={active}
                  title={mode === "grouped" ? "Work › Client · Website" : "Work › Client"}
                  style={{ ...pill(active), padding: "3px 10px", fontSize: "12px" }}
                >
                  {label}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* ── CONTENT ── */}
      <div style={{ flex: 1, minHeight: 0, overflow: "hidden" }}>
        {searching ? (
          <div className="h-full px-4 py-4 md:px-7" data-testid="search-results">
            <TaskGrid tasks={searchResults} onToggleStatus={handleToggleStatus} onEdit={openTask} projects={projects} people={people} searchMode />
          </div>
        ) : view === "kanban" ? (
          <KanbanBoard
            key={day}
            tasks={boardTasks}
            onToggleStatus={handleToggleStatus}
            onEdit={openTask}
            onReschedule={rescheduleTask}
            onRerank={rerankTasks}
            onNewTask={openNewTask}
            dateMode={dateMode}
            onDateModeChange={setDateMode}
            onReviewOverdue={openReview}
            cardActions={cardActions}
            blockLabels={focusLabels}
            today={today}
          />
        ) : (
          <div className="h-full px-4 py-4 md:px-7">
            <TaskGrid tasks={visible} onToggleStatus={handleToggleStatus} onEdit={openTask} projects={projects} people={people} />
          </div>
        )}
      </div>

      <TaskDialog
        open={dialogOpen}
        onClose={closeDialog}
        onSave={dialogActions.onSave}
        onCancel={dialogActions.onCancel}
        onToggleStatus={(id, currentStatus) => handleToggleStatus(id, currentStatus === "DONE" ? "NOT_DONE" : "DONE")}
        onWorkedOn={dialogActions.onWorkedOn}
        onChanged={applyTask}
        onRemoved={removeTask}
        onCreated={applyTask}
        task={editingTask}
        projects={projects}
        people={people}
        defaultDate={newTaskDate}
        defaultMode={newMode}
      />

      <ReviewOverdue
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        tasks={overdue}
        today={today}
        dateMode={dateMode}
        onApplied={() => refetch()}
      />

      {/* Completing a follow-up task: did they deliver? */}
      <Dialog open={!!deliveredAsk} onOpenChange={(v) => !v && setDeliveredAsk(null)}>
        <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
          <DialogTitle className="text-[15px]">Has {deliveredAsk?.assignee?.name.split(/\s+/)[0] ?? "they"} delivered?</DialogTitle>
          <p className="text-[13px] text-[var(--ink-muted)]">&ldquo;{deliveredAsk?.title}&rdquo;</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDeliveredAsk(null)} className="rounded-lg border border-[var(--shell-line-strong)] px-3 py-1.5 text-[13px] text-[var(--ink)]">Not yet</button>
            <button type="button" onClick={() => { if (deliveredAsk) toggleStatus(deliveredAsk.id, "DONE"); setDeliveredAsk(null) }}
              className="rounded-lg bg-[var(--brand)] px-3 py-1.5 text-[13px] font-medium text-white">Yes, delivered</button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Undo toasts */}
      {pendingUndo.size > 0 && (
        <div className="fixed bottom-[136px] left-4 right-4 z-50 flex flex-col items-end gap-2 md:bottom-6 md:left-auto md:right-6">
          {[...pendingUndo.entries()].map(([id, { title }]) => (
            <div key={id} className="flex w-full max-w-[300px] flex-col overflow-hidden rounded-lg border bg-popover shadow-lg">
              <div className="flex items-center gap-2.5 px-3 py-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10">
                  <Check className="h-3 w-3 text-primary" />
                </span>
                <span className="flex-1 truncate text-[13px] font-medium text-foreground" title={title}>{title}</span>
                <button onClick={() => handleUndo(id)} className="flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-semibold text-primary hover:bg-accent transition-colors">
                  <RotateCcw className="h-3 w-3" /> Undo
                </button>
                <button onClick={() => dismissUndo(id)} className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground transition-colors" aria-label="Dismiss">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="h-[2px] w-full bg-muted origin-left" style={{ animation: `shrink-x ${UNDO_DELAY}ms linear forwards` }} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
