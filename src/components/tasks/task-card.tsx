"use client"

import { memo, useCallback } from "react"
import { useDraggable, useDroppable } from "@dnd-kit/core"
import { RotateCw, Route, Star, CornerDownRight } from "lucide-react"
import { formatDayMonth } from "@/lib/dates"
import type { TaskWithRelations } from "@/types/task"
import { useProjectLabelMode, type ProjectLabelMode } from "@/hooks/use-project-label-mode"
import { daysBetween, isFollowUp, isStarred, lateDays, localDayString, type DateMode } from "@/lib/follow-ups"

// Colours are CSS variables from globals.css (--card-*, --ink-*, --brand…);
// their light values are exactly the ones below.
// Mockup spec for .card:
//   background: white, border-radius: 11px, padding: 10px 12px
//   box-shadow: 0 1px 3px rgba(0,0,0,0.06), 0 1px 2px rgba(0,0,0,0.04)
//   border: 1px solid rgba(0,0,0,0.055)
//   hover: box-shadow-md, translateY(-1px), border rgba(0,0,0,0.09)
//
// .card-row: flex, align-items flex-start, gap 9px
// .card-check: 15×15px, radius 4px, border 1.5px rgba(0,0,0,0.18), margin-top 1px
//   hover: border-color #6366f1
// .card-title: font-size 13px, weight 450 (≈ normal), color #18181b, line-height 1.45, tracking -0.005em
// .card-flag: font-size 12px (use 11px icon), margin-left auto, padding-left 6px
// .card-meta: flex, align-items center, gap 5px, margin-top 7px, margin-left 24px
// .card-tag: 11px, 500, color #a1a1aa, bg rgba(0,0,0,0.05), padding 1.5px 7px, radius 4px
// .card-recur: margin-left auto, color #a1a1aa, opacity 0.6, svg 11×11px


function toDateStr(s: string | null | undefined): string { return s ? s.split("T")[0] : "" }

// TSK-15: the date is a small tag at the end of the meta line. Overdue is
// just "5d" on red (5 days late), due today is "today" on amber, anything
// else the plain day.
type DateTagInfo = { label: string; tone: "late" | "today" | "plain"; title: string }

export function dueTag(task: Pick<TaskWithRelations, "dueDate" | "scheduledDate">, today: string): DateTagInfo | null {
  const due = toDateStr(task.dueDate); if (!due) return null
  const scheduled = toDateStr(task.scheduledDate)
  if (due < today) {
    const n = daysBetween(due, today)
    return { label: `${n}d`, tone: "late", title: `${n} day${n === 1 ? "" : "s"} overdue` }
  }
  if (due === today) return { label: "today", tone: "today", title: "Due today" }
  if (scheduled && scheduled > due) return { label: formatDayMonth(due), tone: "late", title: "Scheduled after the due date" }
  // Same day as the column it sits in: nothing to add.
  if (!scheduled || due === scheduled) return null
  return { label: formatDayMonth(due), tone: "plain", title: "Due date" }
}

function scheduledTag(task: Pick<TaskWithRelations, "dueDate" | "scheduledDate">, today: string): DateTagInfo | null {
  const scheduled = toDateStr(task.scheduledDate); if (!scheduled) return null
  const due = toDateStr(task.dueDate)
  if (due && scheduled === due) return null
  if (due && scheduled > due) return { label: formatDayMonth(scheduled), tone: "late", title: "Scheduled after the due date" }
  if (scheduled < today) return { label: formatDayMonth(scheduled), tone: "today", title: "Scheduled date has passed" }
  return { label: formatDayMonth(scheduled), tone: "plain", title: "Scheduled for" }
}

function DateTag({ tag }: { tag: DateTagInfo }) {
  const tone = tag.tone === "late"
    ? { color: "var(--danger)", background: "var(--danger-tint)", fontWeight: 600 }
    : tag.tone === "today"
      ? { color: "var(--warning)", background: "color-mix(in srgb, var(--warning) 14%, transparent)", fontWeight: 500 }
      : { color: "var(--ink-faint)", background: "transparent", fontWeight: 400 }
  return (
    <span data-testid="card-date" title={tag.title} style={{ marginLeft: "auto", flexShrink: 0, whiteSpace: "nowrap", fontSize: "10.5px", lineHeight: 1.3, padding: "1px 6px", borderRadius: "5px", fontVariantNumeric: "tabular-nums", ...tone }}>
      {tag.label}
    </span>
  )
}

export interface TaskCardProps {
  task: TaskWithRelations
  /** The checkbox: toggles done (a follow-up: delivered). Nothing else. */
  onToggleStatus: (id: string, status: "DONE" | "NOT_DONE") => void
  onEdit: (task: TaskWithRelations) => void
  isDragOverlay?: boolean
  dateMode?: DateMode
  groupProjectId?: string
  /** TSK-12: star / unstar for today (only offered in today's column). */
  onToggleStar?: (task: TaskWithRelations) => void
  /** The card sits in today's column: the only place the star shows. */
  inTodayColumn?: boolean
  /** The user's calendar day (defaults to the local one). */
  today?: string
  /** FOC-03, Today: the focus block where this task is done ("→ Acme block 09:30"). */
  blockLabel?: string
}

// ─── Project labels ───────────────────────────────────────

type TaskProject = TaskWithRelations["projects"][number]["project"]

const chipBase: React.CSSProperties = {
  fontSize: "11px", fontWeight: 500, background: "var(--chip-bg)",
  padding: "1.5px 7px", borderRadius: "4px", whiteSpace: "nowrap",
  overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%", minWidth: 0,
}

// Both modes draw "Parent › Child" inside a single chip, like the mockup.
// "grouped": one chip per parent, its sub-projects joined ("Work ›
//   Client · Website"); a top-level project already implied by a group
//   is not repeated.
// "path": one chip per project.
function Crumb({ parent, child, title }: { parent?: string; child: string; title: string }) {
  return (
    <span title={title} style={{ ...chipBase, display: "inline-flex", alignItems: "baseline", gap: "3px", color: "var(--ink-soft)" }}>
      {parent && (
        <>
          <span style={{ color: "var(--ink-faint)", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flexShrink: 1 }}>{parent}</span>
          <span style={{ color: "var(--ink-ghost)", flexShrink: 0 }}>›</span>
        </>
      )}
      <span style={{ overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flexShrink: parent ? 0 : 1, maxWidth: "100%" }}>{child}</span>
    </span>
  )
}

// hideParentId: the card sits inside a titled group for that project, so the
// group's name is dropped from the chips (only the sub-projects remain).
export function ProjectLabels({ projects, mode, hideParentId }: { projects: TaskWithRelations["projects"]; mode: ProjectLabelMode; hideParentId?: string }) {
  if (projects.length === 0) return null
  const list: TaskProject[] = projects.map((tp) => tp.project)

  if (mode === "path") {
    return (
      <>
        {list.map((p) => (
          <Crumb key={p.id} parent={p.parent?.name} child={p.name} title={p.parent ? `${p.parent.name} › ${p.name}` : p.name} />
        ))}
      </>
    )
  }

  const parentIds = new Set(list.map((p) => p.parent?.id).filter(Boolean))
  const groups = new Map<string, { parent: { id: string; name: string } | null; children: TaskProject[] }>()
  for (const p of list) {
    if (!p.parent) {
      if (parentIds.has(p.id)) continue
      groups.set(`root:${p.id}`, { parent: null, children: [p] })
      continue
    }
    const g = groups.get(p.parent.id) ?? { parent: p.parent, children: [] }
    g.children.push(p)
    groups.set(p.parent.id, g)
  }

  return (
    <>
      {[...groups.entries()].map(([key, g]) => {
        if (hideParentId && key === `root:${hideParentId}`) return null
        const names = g.children.map((c) => c.name).join(" · ")
        const showParent = g.parent && g.parent.id !== hideParentId
        return <Crumb key={key} parent={showParent ? g.parent!.name : undefined} child={names} title={g.parent ? `${g.parent.name} › ${names}` : names} />
      })}
    </>
  )
}

// ─── Task Card ────────────────────────────────────────────

const hoverLift = {
  enter: (el: HTMLDivElement) => {
    el.style.boxShadow = "var(--card-shadow-hover)"
    el.style.transform = "translateY(-1px)"
    el.style.borderColor = "var(--card-border-hover)"
  },
  leave: (el: HTMLDivElement, starred: boolean) => {
    el.style.boxShadow = starred ? "var(--card-shadow), inset 0 0 0 1px var(--star-border)" : "var(--card-shadow)"
    el.style.transform = ""
    el.style.borderColor = starred ? "var(--star-border)" : "var(--card-border)"
  },
}

/**
 * Follow-ups (assigneePersonId) get the muted variant A card; my tasks the
 * normal one. Memoised: the board passes stable handlers, so a card only
 * re-renders when its task (or the day / mode) changes.
 */
export const TaskCard = memo(function TaskCard(props: TaskCardProps) {
  return isFollowUp(props.task) ? <FollowUpCard {...props} /> : <OwnTaskCard {...props} />
})

function OwnTaskCard({
  task, onToggleStatus, onEdit, isDragOverlay, dateMode = "scheduledDate", groupProjectId,
  onToggleStar, inTodayColumn = false, today = localDayString(), blockLabel,
}: TaskCardProps) {
  const projectLabelMode = useProjectLabelMode()
  const isDone = task.status === "DONE"
  // TSK-22: no priority flag; the order is the card's place in the column.
  // The star (important) lasts until the task is done: every column shows it,
  // today's column also offers it.
  const starred = !isDone && !isDragOverlay && isStarred(task)
  const canStar = inTodayColumn && !isDone && !isDragOverlay && !!onToggleStar

  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({ id: task.id, data: { task } })
  // TSK-22: a card is also a drop target, so dropping on it reorders the day.
  const { setNodeRef: setDropRef, isOver } = useDroppable({ id: `card:${task.id}`, disabled: isDone || !!isDragOverlay })
  const setNodeRef = useCallback((el: HTMLElement | null) => { setDragRef(el); setDropRef(el) }, [setDragRef, setDropRef])

  // "Worked on" stays in the dialog; the card only shows how often it slipped.
  const postponed = task.postponedCount ?? 0
  const showCounters = !isDone && postponed > 0
  const dateTag = isDone ? null : dateMode === "dueDate" ? scheduledTag(task, today) : dueTag(task, today)

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className="group/card"
      data-testid="task-card"
      data-starred={starred || undefined}
      style={{
        background: "var(--card-bg)",
        borderRadius: "11px",
        padding: "10px 12px",
        cursor: isDragOverlay ? "grabbing" : "grab",
        transition: "box-shadow 0.18s, transform 0.18s",
        boxShadow: isDragOverlay ? "var(--card-shadow-drag)" : isOver ? "var(--card-shadow), inset 0 0 0 1.5px var(--brand)" : starred ? "var(--card-shadow), inset 0 0 0 1px var(--star-border)" : "var(--card-shadow)",
        border: `1px solid ${starred ? "var(--star-border)" : "var(--card-border)"}`,
        position: "relative",
        opacity: isDone || task.track?.status === "PAUSED" ? 0.55 : isDragging && !isDragOverlay ? 0.3 : 1,
        transform: isDragOverlay ? "rotate(1deg)" : undefined,
      }}
      onMouseEnter={(e) => { if (!isDragOverlay) hoverLift.enter(e.currentTarget) }}
      onMouseLeave={(e) => { if (!isDragOverlay) hoverLift.leave(e.currentTarget, starred) }}
    >
      {/* TSK-15 layout E: checkbox column (☐ ★ ⚑ ↻), clean title, then
          projects · →N× · date tag on one line */}
      <div style={{ display: "flex", alignItems: "flex-start", gap: "9px" }}>

        <div data-testid="card-marks" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "5px", width: "15px", flexShrink: 0 }}>
          {/* card-check: a plain checkbox, 15×15px, radius 4px, margin-top 1px */}
          <button
            type="button"
            aria-label={isDone ? "Mark as not done" : "Mark as done"}
            onClick={(e) => { e.stopPropagation(); onToggleStatus(task.id, isDone ? "NOT_DONE" : "DONE") }}
            style={{
              width: "15px", height: "15px", borderRadius: "4px",
              border: isDone ? "1.5px solid var(--brand)" : "1.5px solid var(--card-check)",
              background: isDone ? "var(--brand)" : "transparent",
              flexShrink: 0, marginTop: "1px", transition: "border-color 0.15s",
              cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
            }}
          >
            {isDone && (
              <svg viewBox="0 0 12 12" fill="none" style={{ width: "10px", height: "10px" }}>
                <path d="M2 6l3 3 5-5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </button>

          {/* ☆/★ important */}
          {canStar ? (
            <button
              type="button"
              data-testid="card-star"
              aria-label={starred ? "Remove the star" : "Mark as important"}
              aria-pressed={starred}
              title={starred ? "Important" : "Mark as important"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onToggleStar?.(task) }}
              style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "15px", height: "15px", padding: 0, background: "none", border: "none", cursor: "pointer", color: starred ? "var(--star)" : "var(--ink-ghost)" }}
              className="hover:!text-[var(--star)]"
            >
              <Star style={{ width: "13px", height: "13px", fill: starred ? "currentColor" : "none" }} />
            </button>
          ) : starred && (
            <span data-testid="card-star" aria-label="Important" title="Important" style={{ display: "flex", alignItems: "center", justifyContent: "center", width: "15px", height: "15px", color: "var(--star)" }}>
              <Star style={{ width: "13px", height: "13px", fill: "currentColor" }} />
            </span>
          )}


          {task.routine && (
            <span data-testid="card-recurring" title={task.routine.title !== task.title ? `Recurring: ${task.routine.title}` : "Recurring"} style={{ display: "flex", color: "var(--ink-faint)" }}>
              <RotateCw style={{ width: "15px", height: "15px" }} strokeWidth={1.75} />
            </span>
          )}

          {/* TRK-01: a step of a track — same place and weight as the routine mark */}
          {task.track && (
            <span data-testid="card-track-mark" title={`Track: ${task.track.name} · step ${task.trackOrder ?? "?"} of ${task.track._count?.tasks ?? "?"}`} style={{ display: "flex", color: "var(--ink-faint)" }}>
              <Route style={{ width: "15px", height: "15px" }} strokeWidth={1.75} />
            </span>
          )}
        </div>

        {/* Content area */}
        <div style={{ flex: 1, cursor: "pointer", minWidth: 0 }} onClick={(e) => { e.stopPropagation(); onEdit(task) }}>
          {/* card-title: 13px, normal (~450), #18181b, line-height 1.45, tracking -0.005em */}
          <p style={{
            fontSize: "13px", fontWeight: 400, color: isDone ? "var(--ink-faint)" : "var(--ink)",
            lineHeight: 1.45, letterSpacing: "-0.005em",
            overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2,
            WebkitBoxOrient: "vertical",
            textDecoration: isDone ? "line-through" : "none",
          }}>
            {task.title}
          </p>

          {/* card-meta: projects (no people on the Kanban card, spec 2.1b),
              "→13×" postponed, and the date tag on the right */}
          {(task.projects.length > 0 || showCounters || dateTag || (!isDone && (task.skippedCount ?? 0) > 0)) && (
            <div data-testid="card-meta" style={{ display: "flex", flexWrap: "nowrap", alignItems: "center", gap: "5px", marginTop: "7px", minWidth: 0 }}>
              {task.projects.length > 0 && (
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 5px", minWidth: 0, flex: "0 1 auto" }}>
                  <ProjectLabels projects={task.projects} mode={projectLabelMode} hideParentId={groupProjectId} />
                </span>
              )}
              {showCounters && (
                <span data-testid="postponed-count" title={`Postponed ${postponed}×`} style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: "10.5px", fontVariantNumeric: "tabular-nums", color: "var(--warning)" }}>→{postponed}×</span>
              )}
              {!isDone && (task.skippedCount ?? 0) > 0 && (
                <span data-testid="card-skipped" title="It was late when the next one came: this task covers both" style={{ flexShrink: 0, whiteSpace: "nowrap", fontSize: "10.5px", fontWeight: 600, color: "var(--warning)" }}>↻ {task.skippedCount} skipped</span>
              )}
              {dateTag && <DateTag tag={dateTag} />}
            </div>
          )}

          {/* FOC-03: done inside today's focus block of its project */}
          {blockLabel && !isDone && (
            <p data-testid="card-block" style={{ marginTop: "5px", fontSize: "10.5px", fontWeight: 600, color: "var(--brand)" }}>{blockLabel}</p>
          )}

          {/* TRK-02: a step of a track — "PostHog · 3/6" and its time */}
          {task.track && (
            <p data-testid="card-track" style={{ display: "flex", alignItems: "center", gap: "6px", marginTop: "5px", fontSize: "10.5px", whiteSpace: "nowrap", overflow: "hidden" }}>
              <a href={`/tracks/${task.track.id}`} title={`Track: ${task.track.name}`}
                onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
                style={{ fontWeight: 600, color: "var(--brand)", background: "var(--brand-tint)", borderRadius: "4px", padding: "0 5px", overflow: "hidden", textOverflow: "ellipsis" }}>
                {task.track.shortName || task.track.name} · {task.trackOrder ?? "?"}/{task.track._count?.tasks ?? "?"}{task.track.status === "PAUSED" ? " · paused" : ""}
              </a>
              {task.estimateMinutes ? <span style={{ color: "var(--ink-faint)" }}>{task.estimateMinutes} min</span> : null}
            </p>
          )}

          {/* ↳ the follow-up this task chases (spec 2.1b) */}
          {task.followUpOf && (
            <p title={`Chasing: ${task.followUpOf.title}`} style={{ display: "flex", alignItems: "center", gap: "3px", marginTop: "5px", fontSize: "10.5px", color: "var(--ink-faint)", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>
              <CornerDownRight style={{ width: "10px", height: "10px", flexShrink: 0 }} />
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{task.followUpOf.title}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── Follow-up card (spec 2.1b, variant A "muted") ────────

function FollowUpCard({ task, onToggleStatus, onEdit, isDragOverlay, groupProjectId, today = localDayString() }: TaskCardProps) {
  const projectLabelMode = useProjectLabelMode()
  const isDone = task.status === "DONE"
  const late = isDone ? 0 : lateDays(task, today)
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: task.id, data: { task } })
  const who = task.assignee?.name.split(/\s+/)[0] ?? "Someone"

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      data-testid="follow-up-card"
      style={{
        // Variant A: no shadow, half-transparent, muted title, dashed round checkbox.
        background: "var(--followup-bg)",
        borderRadius: "11px",
        padding: "10px 12px",
        cursor: isDragOverlay ? "grabbing" : "grab",
        boxShadow: isDragOverlay ? "var(--card-shadow-drag)" : "none",
        border: "1px solid var(--followup-border)",
        position: "relative",
        opacity: isDone ? 0.55 : isDragging && !isDragOverlay ? 0.3 : 1,
        transform: isDragOverlay ? "rotate(1deg)" : undefined,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: "9px" }}>
        <button
          type="button"
          aria-label={isDone ? "Mark as not delivered" : "Mark as delivered"}
          title={isDone ? "Delivered" : "Delivered?"}
          onClick={(e) => { e.stopPropagation(); onToggleStatus(task.id, isDone ? "NOT_DONE" : "DONE") }}
          style={{
            width: "15px", height: "15px", borderRadius: "50%", flexShrink: 0, marginTop: "1px",
            border: isDone ? "1.5px solid var(--followup-accent)" : "1.5px dashed var(--card-check)",
            background: isDone ? "var(--followup-accent)" : "transparent",
            cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
          }}
        >
          {isDone && (
            <svg viewBox="0 0 12 12" fill="none" style={{ width: "9px", height: "9px" }}>
              <path d="M2 6l3 3 5-5" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>
        <div style={{ flex: 1, cursor: "pointer", minWidth: 0 }} onClick={(e) => { e.stopPropagation(); onEdit(task) }}>
          <p style={{
            fontSize: "13px", color: isDone ? "var(--ink-faint)" : "var(--followup-ink)", lineHeight: 1.45, letterSpacing: "-0.005em",
            overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
            textDecoration: isDone ? "line-through" : "none",
          }}>
            {task.title}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px", marginTop: "7px", minWidth: 0 }}>
            <ProjectLabels projects={task.projects} mode={projectLabelMode} hideParentId={groupProjectId} />
            <span data-testid="follow-up-who" title={`${task.assignee?.name ?? "Someone"} is to deliver this`} style={{ fontSize: "11px", color: "var(--ink-faint)", whiteSpace: "nowrap" }}>⏳ {who}</span>
            {(task.nudgeCount ?? 0) > 0 && !isDone && (
              <span title={`Nudged ${task.nudgeCount}×`} style={{ fontSize: "10.5px", color: "var(--ink-faint)", whiteSpace: "nowrap" }}>· nudged {task.nudgeCount}×</span>
            )}
            {late > 0 && <DateTag tag={{ label: `${late}d`, tone: "late", title: `Their deadline was ${late} day${late === 1 ? "" : "s"} ago` }} />}
          </div>
        </div>
      </div>
    </div>
  )
}
