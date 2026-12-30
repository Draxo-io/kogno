"use client"

import { memo } from "react"
import { useDroppable } from "@dnd-kit/core"
import { Plus, ListChecks } from "lucide-react"
import { TaskCard, type TaskCardProps } from "./task-card"
import { isFollowUp, isStarred, localDayString, type DateMode } from "@/lib/follow-ups"
import type { KanbanColumn, TaskWithRelations } from "@/types/task"
import { useProjectLabelMode } from "@/hooks/use-project-label-mode"
import { byRank, NEW_TASK_RANK, type Ranked } from "@/lib/task-rank"

/**
 * TSK-22: a day's order. Done last, follow-ups after my own work, then the
 * hidden order (`rank`, higher first, newest first on a tie); dates and
 * priority no longer decide. Shared with the board's drag-to-reorder.
 */
export function byBoardOrder(a: TaskWithRelations, b: TaskWithRelations): number {
  if (a.status === "DONE" && b.status !== "DONE") return 1
  if (a.status !== "DONE" && b.status === "DONE") return -1
  if (isFollowUp(a) !== isFollowUp(b)) return isFollowUp(a) ? 1 : -1
  return byRank(asRanked(a), asRanked(b))
}

export const asRanked = (t: TaskWithRelations): Ranked => ({ id: t.id, rank: t.rank ?? NEW_TASK_RANK, createdAt: t.createdAt })

/** Column and band counters: "4" or, with follow-ups, "4 · ⏳1" (spec 2.1b). */
export function countLabel(tasks: TaskWithRelations[]): string {
  const followUps = tasks.filter(isFollowUp).length
  const own = tasks.length - followUps
  return followUps > 0 ? `${own} · ⏳${followUps}` : String(own)
}

// Top-level project a task belongs to (its first project's parent, or the
// project itself). Tasks without a project, or done, are never framed.
function groupOf(task: TaskWithRelations): { id: string; name: string } | null {
  if (task.status === "DONE") return null
  const p = task.projects[0]?.project
  if (!p) return null
  return p.parent ?? { id: p.id, name: p.name }
}

interface KanbanColumnProps {
  column: KanbanColumn
  isOverdue?: boolean
  isToday?: boolean
  onToggleStatus: (id: string, status: "DONE" | "NOT_DONE") => void
  onEdit: (task: TaskWithRelations) => void
  /** "Add task": called with the column's day (none for the Inbox). */
  onNewTask?: (date?: string) => void
  /** Overdue column: opens "Review overdue" (TSK-11). */
  onReview?: () => void
  dateMode?: DateMode
  /** Phone layout (MOB-01): one day at a time, the column takes the full width. */
  fluid?: boolean
  /** Card actions (TSK-12 star) passed through to every card. */
  cardActions?: Pick<TaskCardProps, "onToggleStar">
  today?: string
  /** TDY-02: "In Acme focus" on the tasks today's focus holds. */
  blockLabels?: Record<string, string>
}

// Mockup spec:
//   .col: width 240px, flex-shrink 0, flex-col, gap 6px
//   .col-header: flex, justify-between, padding 0 4px 8px
//   .col-title: 12px, 600, color --ink-muted, letter-spacing 0.01em
//   .col-count: 11px, 500, color --ink-faint, bg --chip-bg, padding 1px 6px, radius 10px
//   .col.overdue .col-title: --danger
//   .col.overdue .col-count: bg --danger-tint, color --danger
//   .col.today .col-title: --brand
//   .col.today .col-count: bg --brand-tint, color --brand-count
//   .col.today .col-inner: border-left 2px solid --brand, padding-left 10px, margin-left -2px
//   .col-inner: flex-col, gap 5px
//   .add-task: flex, gap 8px, padding 8px 12px, radius 11px, color --ink-faint, 12.5px
//             border 1.5px dashed transparent
//             hover: bg --card-bg (70%), border --shell-line-strong, color --ink-muted
// Colours are CSS variables from globals.css (light values = the v6 card).

// Memoised: a change to one task re-renders only the columns whose props changed.
export const KanbanColumnView = memo(function KanbanColumnView({
  column, isOverdue, isToday,
  onToggleStatus,
  onEdit, onNewTask, onReview, dateMode, fluid, cardActions, blockLabels, today = localDayString(),
}: KanbanColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id })

  const labelMode = useProjectLabelMode()
  const grouped = labelMode === "grouped"

  const flat = [...column.tasks].sort(byBoardOrder)

  // Grouped mode: every project gets its own band, even with a single card, so
  // all of a project's work for that day sits together. Bands are ordered by
  // their first card, and inside a band the hidden order rules. Tasks with
  // no project (and done ones) stay loose at the end.
  type Run = { key: string; name: string; banded: boolean; tasks: TaskWithRelations[]; divider?: boolean }
  let runs: Run[]
  if (grouped) {
    const bands = new Map<string, Run>()
    const loose: TaskWithRelations[] = []
    for (const task of flat) {
      const g = groupOf(task)
      if (!g) { loose.push(task); continue }
      const band = bands.get(g.id) ?? { key: g.id, name: g.name, banded: true, tasks: [] }
      band.tasks.push(task)
      bands.set(g.id, band)
    }
    for (const b of bands.values()) b.tasks.sort(byBoardOrder)
    runs = [...bands.values()].sort((a, b) => {
      const d = byBoardOrder(a.tasks[0], b.tasks[0])
      return d !== 0 ? d : a.name.localeCompare(b.name)
    })
    runs.push(...loose.map((t) => ({ key: `solo:${t.id}`, name: "", banded: false, tasks: [t] })))
  } else {
    // C1 (Full path): the starred tasks rise to the top of Today, above a line.
    const starred = isToday ? flat.filter((t) => t.status !== "DONE" && isStarred(t)) : []
    const rest = starred.length ? flat.filter((t) => !starred.includes(t)) : flat
    runs = [
      ...starred.map((t) => ({ key: `solo:${t.id}`, name: "", banded: false, tasks: [t] })),
      ...rest.map((t, i) => ({ key: `solo:${t.id}`, name: "", banded: false, tasks: [t], divider: starred.length > 0 && i === 0 })),
    ]
  }

  const titleColor = isOverdue ? "var(--danger)" : isToday ? "var(--brand)" : "var(--ink-muted)"
  const countBg = isOverdue ? "var(--danger-tint)" : isToday ? "var(--brand-tint)" : "var(--chip-bg)"
  const countColor = isOverdue ? "var(--danger)" : isToday ? "var(--brand-count)" : "var(--ink-faint)"

  return (
    <div
      data-testid={`kanban-column-${column.id}`}
      style={{ width: fluid ? "100%" : "240px", minWidth: 0, flexShrink: 0, display: "flex", flexDirection: "column", gap: "6px" }}
    >

      {/* Column header: sticky at the top */}
      <div style={{ position: "sticky", top: 0, zIndex: 10, background: fluid ? "var(--shell-bg)" : "var(--shell-topbar)", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 4px 8px" }}>
        <h3 style={{ fontSize: "12px", fontWeight: 600, color: titleColor, letterSpacing: "0.01em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {column.label}
        </h3>
        {column.tasks.length > 0 && (
          <span data-testid="column-count" style={{ fontSize: "11px", fontWeight: 500, color: countColor, background: countBg, padding: "1px 6px", borderRadius: "10px", flexShrink: 0 }}>
            {countLabel(column.tasks)}
          </span>
        )}
      </div>

      {/* Review overdue (TSK-11) — replaces "Move all to today" */}
      {isOverdue && onReview && column.tasks.length > 0 && (
        <button
          type="button"
          onClick={onReview}
          style={{
            display: "flex", alignItems: "center", justifyContent: "center", gap: "4px",
            width: "100%", padding: "6px 8px", borderRadius: "7px",
            border: "1px solid var(--danger-border)", background: "var(--danger-bg)",
            fontSize: "12px", fontWeight: 500, color: "var(--danger)", cursor: "pointer",
            transition: "background 0.15s", fontFamily: "inherit",
          }}
        >
          <ListChecks style={{ width: "12px", height: "12px" }} />
          Review overdue ({column.tasks.length})
        </button>
      )}

      {/* Cards container — TODAY gets left accent */}
      <div
        ref={setNodeRef}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "5px",
          minHeight: "60px",
          ...(isToday ? {
            borderLeft: "2px solid var(--brand)",
            paddingLeft: "10px",
            marginLeft: "-2px",
          } : {}),
          ...(isOver ? { background: "var(--brand-drop)", borderRadius: "7px" } : {}),
        }}
      >
        {runs.map((run, i) => {
          const cards = run.tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              onToggleStatus={onToggleStatus}
              onEdit={onEdit}
              dateMode={dateMode}
              groupProjectId={run.banded ? run.key : undefined}
              today={today}
              inTodayColumn={!!isToday}
              blockLabel={blockLabels?.[task.id]}
              {...cardActions}
            />
          ))
          if (!run.banded) {
            if (!run.divider) return cards
            return [<div key={`${run.key}-divider`} data-testid="commitments-divider" style={{ borderTop: "1px dashed var(--shell-line-strong)", margin: "4px 0" }} />, ...cards]
          }
          // Option 1 from the mockup: tinted band, no border, project title on
          // top and extra space around it so neighbouring groups never merge.
          return (
            <div
              key={`${run.key}-${i}`}
              style={{
                display: "flex", flexDirection: "column", gap: "5px",
                padding: "5px", margin: "7px -5px", borderRadius: "14px",
                background: "var(--band-bg)",
              }}
            >
              <div style={{
                display: "flex", justifyContent: "space-between", alignItems: "baseline",
                padding: "1px 7px", fontSize: "9.5px", fontWeight: 700, color: "var(--band-ink)",
                textTransform: "uppercase", letterSpacing: "0.07em",
              }}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{run.name}</span>
                <span style={{ fontWeight: 600, letterSpacing: 0, fontVariantNumeric: "tabular-nums" }}>{countLabel(run.tasks)}</span>
              </div>
              {cards}
            </div>
          )
        })}

        {/* Add task — mockup .add-task */}
        {onNewTask && !isOverdue && (
          <button
            type="button"
            onClick={() => onNewTask(column.date ? localDayString(column.date) : undefined)}
            style={{
              display: "flex", alignItems: "center", gap: "8px",
              padding: "8px 12px", borderRadius: "11px",
              color: "var(--ink-faint)", fontSize: "12.5px", cursor: "pointer",
              border: "1.5px dashed transparent", background: "transparent",
              transition: "all 0.15s", fontFamily: "inherit", width: "100%",
            }}
            className="hover:!border-[var(--shell-line-strong)] hover:!bg-[color-mix(in_srgb,var(--card-bg)_70%,transparent)] hover:!text-[var(--ink-muted)]"
          >
            <Plus style={{ width: "13px", height: "13px" }} />
            Add task
          </button>
        )}
      </div>
    </div>
  )
})
