"use client"

import { useEffect, useMemo, useState } from "react"
import { cn } from "@/lib/utils"
import { Badge } from "@/components/ui/badge"
import { AlignLeft, Repeat, X } from "lucide-react"
import { formatDayMonth } from "@/lib/dates"
import { isFollowUp, localDayString } from "@/lib/follow-ups"
import type { TaskWithRelations } from "@/types/task"
import { AvatarStack } from "./task-bits"
import { requestDoneTasks } from "@/hooks/use-tasks"

export type SortBy = "dueDate" | "scheduledDate" | "order" | "name"


function sortTasks(tasks: TaskWithRelations[], sortBy: SortBy): TaskWithRelations[] {
  return [...tasks].sort((a, b) => {
    switch (sortBy) {
      case "dueDate": {
        if (!a.dueDate && !b.dueDate) return 0
        if (!a.dueDate) return 1
        if (!b.dueDate) return -1
        return a.dueDate.localeCompare(b.dueDate)
      }
      case "scheduledDate": {
        if (!a.scheduledDate && !b.scheduledDate) return 0
        if (!a.scheduledDate) return 1
        if (!b.scheduledDate) return -1
        return a.scheduledDate.localeCompare(b.scheduledDate)
      }
      case "order": {
        // TSK-22: the hidden order (higher first, newest on a tie).
        return (b.rank ?? 50) - (a.rank ?? 50) || b.createdAt.localeCompare(a.createdAt)
      }
      case "name": {
        return a.title.localeCompare(b.title)
      }
    }
  })
}

function toDateStr(s: string | null | undefined) { return s ? s.split("T")[0] : "" }
/** The user's local calendar day (the UTC one is wrong around midnight). */
function todayStr() { return localDayString() }

function DateCell({ value }: { value: string | null | undefined }) {
  if (!value) return <span className="text-[11px] text-muted-foreground/30">—</span>
  return <span className="text-[11px] text-muted-foreground">{formatDayMonth(value)}</span>
}

function DueDateCell({ task }: { task: TaskWithRelations }) {
  const due = toDateStr(task.dueDate)
  if (!due) return <span className="text-[11px] text-muted-foreground/30">—</span>

  const scheduled = toDateStr(task.scheduledDate)
  const today = todayStr()
  const overdue = due < today
  const missedDeadline = !!scheduled && scheduled > due

  return (
    <span className={cn(
      "text-[11px]",
      (overdue || missedDeadline) ? "text-red-600 dark:text-red-400 font-medium" : "text-muted-foreground"
    )} title={overdue ? "Due date has passed" : missedDeadline ? "Scheduled after due date" : undefined}>
      {formatDayMonth(due)}
    </span>
  )
}

type ListFilters = { status: string; priority: string; projectId: string; personId: string }

/** People shown on a row: the follow-up's assignee first, then the people linked. */
function rowPeople(task: TaskWithRelations) {
  const linked = task.people.map((p) => p.person)
  return task.assignee ? [task.assignee, ...linked.filter((p) => p.id !== task.assignee!.id)] : linked
}

export function TaskRow({
  task,
  onToggleStatus,
  onEdit,
  onFilterProject,
  onFilterPerson,
}: {
  task: TaskWithRelations
  onToggleStatus: (id: string, status: "DONE" | "NOT_DONE") => void
  onEdit: (task: TaskWithRelations) => void
  onFilterProject?: (id: string) => void
  onFilterPerson?: (id: string) => void
}) {
  const isDone = task.status === "DONE"
  const followUp = isFollowUp(task)
  const projects = task.projects.map((p) => p.project)
  const shownProjects = projects.slice(0, 2)
  const people = rowPeople(task)

  const chips = (
    <>
      {shownProjects.map((p) => (
        <button key={p.id} type="button" title={`Show only ${p.parent ? `${p.parent.name} › ` : ""}${p.name}`}
          onClick={(e) => { e.stopPropagation(); onFilterProject?.(p.id) }}
          className="max-w-[160px] truncate rounded-[4px] bg-[var(--chip-bg)] px-1.5 py-[1px] text-[11px] font-medium text-[var(--ink-soft)] hover:bg-[var(--shell-pressed)]">
          {p.name}
        </button>
      ))}
      {projects.length > shownProjects.length && <span className="text-[10.5px] text-[var(--ink-faint)]">+{projects.length - shownProjects.length}</span>}
      <AvatarStack people={people} onSelect={onFilterPerson} />
    </>
  )

  return (
    <div data-testid="task-row" className={cn("flex flex-col gap-1 px-4 py-2.5 transition-colors border-b last:border-b-0 hover:bg-accent/50 sm:flex-row sm:items-center sm:gap-2", followUp && "bg-[var(--followup-bg)]")}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {/* Checkbox (round and dashed for a follow-up: delivered) */}
        <button
          aria-label={followUp ? (isDone ? "Mark as not delivered" : "Mark as delivered") : (isDone ? "Mark as not done" : "Mark as done")}
          onClick={(e) => { e.stopPropagation(); onToggleStatus(task.id, isDone ? "NOT_DONE" : "DONE") }}
          className={cn(
            "flex h-4 w-4 shrink-0 items-center justify-center border transition-colors",
            followUp ? "rounded-full" : "rounded-sm",
            isDone
              ? "border-primary bg-primary text-primary-foreground"
              : cn("border-muted-foreground/40 hover:border-primary", followUp && "border-dashed")
          )}
        >
          {isDone && (
            <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none">
              <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>

        {/* Clickable content */}
        <div className="flex flex-1 cursor-pointer items-center gap-2 min-w-0" onClick={() => onEdit(task)}>
          <span className={cn("flex-1 truncate text-sm", isDone && "line-through text-muted-foreground", followUp && !isDone && "text-[var(--followup-ink)]")}>
            {followUp && <span className="mr-1 text-[11.5px] text-[var(--ink-faint)]">⏳ {task.assignee?.name.split(/\s+/)[0]} ·</span>}
            {task.title}
            {isDone && <span className="ml-1.5 text-[10.5px] font-medium uppercase tracking-wide text-[var(--ink-faint)] no-underline">{followUp ? "delivered" : "done"}</span>}
          </span>

          {/* TSK-20: comments indicator */}
          {!!task.comments?.length && (
            <span title={`${task.comments.length} comment${task.comments.length === 1 ? "" : "s"}`} className="shrink-0">
              <AlignLeft className="h-3 w-3 text-muted-foreground/40" />
            </span>
          )}

          {/* TSK-01: projects and people, between the title and the dates (desktop) */}
          <div className="hidden min-w-0 shrink items-center gap-1.5 sm:flex">{chips}</div>

          <div className="hidden items-center gap-1.5 sm:flex shrink-0">
            {task.routine && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 gap-0.5">
                <Repeat className="h-2.5 w-2.5" />
              </Badge>
            )}
          </div>

          {/* Date columns */}
          <div className="hidden sm:flex items-center gap-4 shrink-0">
            <div className="w-16 text-right">
              <DateCell value={task.scheduledDate} />
            </div>
            <div className="w-16 text-right">
              <DueDateCell task={task} />
            </div>
          </div>
        </div>
      </div>
      {/* Phone: chips under the title */}
      {(projects.length > 0 || people.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 pl-[44px] sm:hidden">{chips}</div>
      )}
    </div>
  )
}

interface TaskGridProps {
  tasks: TaskWithRelations[]
  onToggleStatus: (id: string, status: "DONE" | "NOT_DONE") => void
  onEdit: (task: TaskWithRelations) => void
  projects: { id: string; name: string }[]
  people?: { id: string; name: string }[]
  /** Search results (TSK-03): every status, done ones marked. */
  searchMode?: boolean
  /** Controlled status / priority / project filters (the project page); otherwise the list keeps its own. */
  filters?: { status: string; priority: string; projectId: string }
  onFilterChange?: (key: "status" | "priority" | "projectId", value: string) => void
}

export function TaskGrid({ tasks, onToggleStatus, onEdit, projects, people = [], searchMode, filters: controlled, onFilterChange }: TaskGridProps) {
  const [sortBy, setSortBy] = useState<SortBy>("dueDate")
  const [own, setOwn] = useState<ListFilters>({ status: "NOT_DONE", priority: "", projectId: "", personId: "" })
  const filters: ListFilters = useMemo(() => (controlled ? { ...controlled, personId: own.personId } : own), [controlled, own])
  const setFilter = (key: keyof ListFilters, value: string) => {
    if (controlled && onFilterChange && key !== "personId") onFilterChange(key, value)
    else setOwn((f) => ({ ...f, [key]: value }))
  }

  // Data loading only: the list holds the recent done tasks; "Done", "All"
  // and the search ask the useTasks() above for the older ones.
  const needsOlderDone = !!searchMode || filters.status !== "NOT_DONE"
  useEffect(() => { if (needsOlderDone) requestDoneTasks() }, [needsOlderDone])

  const filtered = useMemo(() => tasks.filter((t) => {
    if (!searchMode && filters.status && t.status !== filters.status) return false
    if (filters.priority && t.priority !== filters.priority) return false
    if (filters.projectId && !t.projects.some((p) => p.projectId === filters.projectId || p.project.parent?.id === filters.projectId)) return false
    if (filters.personId && !t.people.some((p) => p.personId === filters.personId) && t.assigneePersonId !== filters.personId) return false
    return true
  }), [tasks, filters, searchMode])

  const sorted = useMemo(() => {
    const list = sortTasks(filtered, sortBy)
    // Search: open tasks first, done ones after.
    return searchMode ? [...list.filter((t) => t.status !== "DONE"), ...list.filter((t) => t.status === "DONE")] : list
  }, [filtered, sortBy, searchMode])

  const personName = filters.personId ? (people.find((p) => p.id === filters.personId)?.name
    ?? tasks.flatMap((t) => [...t.people.map((p) => p.person), ...(t.assignee ? [t.assignee] : [])]).find((p) => p.id === filters.personId)?.name) : null

  return (
    <div className="flex h-full flex-col gap-3">
      {/* Filter + sort bar */}
      <div className="flex flex-wrap gap-2 items-center shrink-0">
        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortBy)}
          className="rounded-md border border-input bg-transparent px-2 py-1 text-sm font-medium"
        >
          <option value="dueDate">Sort: Due date</option>
          <option value="scheduledDate">Sort: Scheduled date</option>
          <option value="order">Sort: My order</option>
          <option value="name">Sort: Name</option>
        </select>

        <div className="h-4 w-px bg-border" />

        {!searchMode && (
          <select
            aria-label="Status"
            value={filters.status}
            onChange={(e) => setFilter("status", e.target.value)}
            className="rounded-md border border-input bg-transparent px-2 py-1 text-sm"
          >
            <option value="">All Status</option>
            <option value="NOT_DONE">Not Done</option>
            <option value="DONE">Done</option>
          </select>
        )}


        {projects.length > 0 && (
          <select
            aria-label="Project"
            value={filters.projectId}
            onChange={(e) => setFilter("projectId", e.target.value)}
            className="max-w-[200px] rounded-md border border-input bg-transparent px-2 py-1 text-sm"
          >
            <option value="">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        )}

        {personName && (
          <button type="button" onClick={() => setFilter("personId", "")} className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-tint)] px-2.5 py-1 text-[12px] font-medium text-[var(--brand)]">
            {personName} <X className="h-3 w-3" />
          </button>
        )}
        <span className="ml-auto text-[12px] text-[var(--ink-faint)]">{sorted.length} {sorted.length === 1 ? "task" : "tasks"}</span>
      </div>

      {/* Task list — TSK-02: its own scroll, header fixed on top */}
      {sorted.length === 0 ? (
        <div className="rounded-md border p-6 text-center text-sm text-muted-foreground">No tasks found</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto rounded-md border" data-testid="task-list-scroll">
          {/* Column headers */}
          <div className="sticky top-0 z-10 hidden items-center gap-2 border-b bg-[var(--shell-topbar)] px-4 py-1.5 sm:flex">
            <div className="w-4 shrink-0" />
            <div className="w-3 shrink-0" />
            <div className="flex flex-1 items-center gap-2">
              <span className="flex-1" />
              <div className="flex items-center gap-4 shrink-0">
                <span className="w-16 text-right text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Scheduled</span>
                <span className="w-16 text-right text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Due</span>
              </div>
            </div>
          </div>
          {sorted.map((task) => (
            <TaskRow key={task.id} task={task} onToggleStatus={onToggleStatus} onEdit={onEdit}
              onFilterProject={(id) => setFilter("projectId", id)} onFilterPerson={(id) => setFilter("personId", id)} />
          ))}
        </div>
      )}
    </div>
  )
}
