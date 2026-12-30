"use client"

import { asRanked, byBoardOrder } from "./kanban-column"
import { ranksForMove } from "@/lib/task-rank"
import { checkRoutineMove, RoutineMoveDialog, type RoutineMode, type RoutineMoveCheck } from "@/components/routines/routine-move-dialog"
import { useCallback, useMemo, useState } from "react"
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { KanbanColumnView } from "./kanban-column"
import { TaskCard, type TaskCardProps } from "./task-card"
import { boardDay, dayOf, isFollowUp, isOverdue, localDayString, type DateMode } from "@/lib/follow-ups"
import { toast } from "@/components/toaster"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { startOfDay, addDays, formatColumnDate } from "@/lib/dates"
import { useIsMobile } from "@/hooks/use-is-mobile"
import { buildDayChips, DayChips, OverdueStrip } from "./kanban-mobile"
import type { TaskWithRelations, KanbanColumn } from "@/types/task"

const TOTAL_DAYS = 30
const VISIBLE_DAYS = 6
/** Days offered as chips on a phone (MOB-01). */
const MOBILE_DAYS = 14

interface KanbanBoardProps {
  tasks: TaskWithRelations[]
  onToggleStatus: (id: string, status: "DONE" | "NOT_DONE") => void
  onEdit: (task: TaskWithRelations) => void
  /**
   * A drop on a day column. "Scheduled for": `scheduledDate` (a postponement,
   * optionally with the deadline). "Due date": only `dueDate` moves.
   */
  onReschedule: (id: string, patch: { scheduledDate?: string; dueDate?: string; routineMode?: RoutineMode }) => void
  /** TSK-22: new hidden scores after a card is dropped on another of its day. */
  onRerank?: (ranks: Record<string, number>) => void
  onNewTask: (date?: string) => void
  dateMode: DateMode
  onDateModeChange: (mode: DateMode) => void
  /** Opens "Review overdue" (TSK-11). */
  onReviewOverdue?: () => void
  cardActions?: Pick<TaskCardProps, "onToggleStar">
  /** TDY-02: "In Acme focus", by task id. */
  blockLabels?: Record<string, string>
  today?: string
}

/** "YYYY-MM-DD" → "DD/MM/YYYY" (calendar day, no time zone involved). */
function formatDisplayDay(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
}

export function KanbanBoard({ tasks, onToggleStatus, onEdit, onReschedule, onRerank, onNewTask, dateMode, onReviewOverdue, cardActions, blockLabels, today: todayProp }: KanbanBoardProps) {
  const today = todayProp ?? localDayString()
  const [activeTask, setActiveTask] = useState<TaskWithRelations | null>(null)
  const [pageStart, setPageStart] = useState(0)
  const isMobile = useIsMobile()
  const [mobileDay, setMobileDay] = useState("day-0")
  const [confirmDialog, setConfirmDialog] = useState<{
    taskId: string
    scheduledDate: string
    currentDueDate: string
    newDueDate: string
  } | null>(null)
  // TRK-01: a track step dropped on a later day asks how to move it.
  // RTN-02: a routine task dropped on or after its next occurrence asks how.
  const [routineMove, setRoutineMove] = useState<{ task: TaskWithRelations; to: string; check: RoutineMoveCheck } | null>(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  )

  const { allDayColumns, overdueColumn, inboxColumn, columnDateMap, columnOfTask } = useMemo(() => {
    // Columns are the user's local days; task days are calendar days
    // ("YYYY-MM-DD" of the stored midnight-UTC date) — compared as strings.
    const todayDate = startOfDay(new Date())
    const dateMap = new Map<string, string>()
    const byDay = new Map<string, KanbanColumn>()

    const dayColumns: KanbanColumn[] = Array.from({ length: TOTAL_DAYS }, (_, i) => {
      const date = addDays(todayDate, i)
      const col: KanbanColumn = {
        id: `day-${i}`,
        label: formatColumnDate(date, todayDate),
        date,
        tasks: [],
      }
      dateMap.set(col.id, localDayString(date))
      byDay.set(localDayString(date), col)
      return col
    })

    const overdue: KanbanColumn = { id: "overdue", label: "Overdue", date: null, tasks: [] }
    const inbox: KanbanColumn = { id: "inbox", label: "Inbox", date: null, tasks: [] }

    for (const task of tasks) {
      if (!task.scheduledDate && !task.dueDate) {
        // Only show in Inbox if the task has no project — truly unstructured
        if (task.projects.length === 0) {
          inbox.tasks.push(task)
        }
        continue
      }
      // The one overdue rule (src/lib/follow-ups.ts), in the board's date mode.
      if (isOverdue(task, today, dateMode)) {
        overdue.tasks.push(task)
      } else {
        const day = boardDay(task, dateMode)
        if (day) byDay.get(day)?.tasks.push(task)
      }
    }

    // TSK-22: which column a card sits in (a drop on a card means its column).
    const columnOfTask = new Map<string, { id: string; tasks: TaskWithRelations[] }>()
    for (const col of [overdue, inbox, ...dayColumns]) for (const t of col.tasks) columnOfTask.set(t.id, col)
    return { allDayColumns: dayColumns, overdueColumn: overdue, inboxColumn: inbox, columnDateMap: dateMap, columnOfTask }
  }, [tasks, dateMode, today])

  const visibleDayColumns = allDayColumns.slice(pageStart, pageStart + VISIBLE_DAYS)
  const showOverdue = overdueColumn.tasks.some((t) => t.status !== "DONE")
  const showInbox = inboxColumn.tasks.some((t) => t.status !== "DONE")
  const canGoBack = pageStart > 0
  const canGoForward = pageStart + VISIBLE_DAYS < TOTAL_DAYS

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveTask(tasks.find((t) => t.id === event.active.id) ?? null)
  }, [tasks])

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    setActiveTask(null)
    const { active, over } = event
    if (!over) return

    const task = tasks.find((t) => t.id === active.id)
    if (!task) return

    let overId = String(over.id)
    if (overId.startsWith("card:")) {
      const targetId = overId.slice(5)
      const col = columnOfTask.get(targetId)
      if (!col) return
      // Same column: reorder the day (the hidden order), before or after the
      // card depending on where it was dropped.
      if (col === columnOfTask.get(task.id)) {
        if (targetId === task.id || !onRerank) return
        const list = col.tasks.filter((t) => t.status !== "DONE" && !isFollowUp(t)).sort(byBoardOrder)
        const from = list.findIndex((t) => t.id === task.id)
        let to = list.findIndex((t) => t.id === targetId)
        if (from < 0 || to < 0) return
        const r = active.rect.current.translated
        const below = r ? r.top + r.height / 2 > over.rect.top + over.rect.height / 2 : from < to
        if (from < to && !below) to -= 1
        if (from > to && below) to += 1
        const ranks = ranksForMove(list.map(asRanked), from, to)
        if (Object.keys(ranks).length) onRerank(ranks)
        return
      }
      overId = col.id
    }
    const targetDay = columnDateMap.get(overId)
    if (!targetDay) return
    if (boardDay(task, dateMode) === targetDay) return

    // "Due date" view: the drop moves the deadline, not the scheduled day —
    // so no postponement is recorded. A follow-up's deadline is the other
    // person's: it is not moved by a drag.
    if (dateMode === "dueDate") {
      if (isFollowUp(task)) {
        toast({ message: "A follow-up's deadline is theirs. Open it to snooze the reminder." })
        return
      }
      onReschedule(task.id, { dueDate: targetDay })
      return
    }

    // RTN-02: a routine task (its deadline is its occurrence) reaching the
    // next occurrence asks "Skip the next one" or "Shift the routine".
    if (task.routineId) {
      void checkRoutineMove(task, targetDay).then((check) => {
        if (check) setRoutineMove({ task, to: targetDay, check })
        else onReschedule(task.id, { scheduledDate: targetDay })
      })
      return
    }

    // "Scheduled for": dragging just moves the day (TSK-10): a postponement
    // for my task, a snooze for a follow-up.
    const due = dayOf(task.dueDate)
    if (due && !isFollowUp(task) && due < targetDay) {
      setConfirmDialog({
        taskId: task.id,
        scheduledDate: targetDay,
        currentDueDate: formatDisplayDay(due),
        newDueDate: formatDisplayDay(targetDay),
      })
      return
    }

    onReschedule(task.id, { scheduledDate: targetDay })
  }, [tasks, columnDateMap, columnOfTask, dateMode, onReschedule, onRerank])

  const confirmPostpone = (
    <>
      {routineMove && (
        <RoutineMoveDialog title={routineMove.task.title} to={routineMove.to} check={routineMove.check}
          onConfirm={(mode) => { onReschedule(routineMove.task.id, { scheduledDate: routineMove.to, routineMode: mode }); setRoutineMove(null) }}
          onCancel={() => setRoutineMove(null)} />
      )}
      {/* Confirm postpone dialog */}
      <Dialog open={!!confirmDialog} onOpenChange={(v) => !v && setConfirmDialog(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Postpone due date?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This task has a due date of{" "}
            <span className="font-medium text-foreground">{confirmDialog?.currentDueDate}</span>.
            Do you want to postpone it to{" "}
            <span className="font-medium text-foreground">{confirmDialog?.newDueDate}</span>?
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => { if (confirmDialog) { onReschedule(confirmDialog.taskId, { scheduledDate: confirmDialog.scheduledDate }); setConfirmDialog(null) } }}>
              Keep due date
            </Button>
            <Button onClick={() => { if (confirmDialog) { onReschedule(confirmDialog.taskId, { scheduledDate: confirmDialog.scheduledDate, dueDate: confirmDialog.scheduledDate }); setConfirmDialog(null) } }}>
              Postpone to {confirmDialog?.newDueDate}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )

  // ── Phone: one day at a time, chips to switch day (MOB-01) ──
  if (isMobile) {
    const mobileDays = allDayColumns.slice(0, MOBILE_DAYS)
    const chips = buildDayChips(overdueColumn, mobileDays, inboxColumn)
    const selectedId = chips.some((c) => c.id === mobileDay) ? mobileDay : "day-0"
    const column =
      selectedId === "overdue" ? overdueColumn
      : selectedId === "inbox" ? inboxColumn
      : mobileDays.find((c) => c.id === selectedId) ?? mobileDays[0]
    const overdueCount = overdueColumn.tasks.filter((t) => t.status !== "DONE").length
    return (
      <div className="h-full overflow-y-auto px-3 pt-3" data-testid="kanban-mobile">
        <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
          <OverdueStrip count={overdueCount} onReview={onReviewOverdue ?? (() => setMobileDay("overdue"))} />
          <DayChips chips={chips} selected={selectedId} onSelect={setMobileDay} />
          <KanbanColumnView
            key={column.id}
            column={column}
            fluid
            isOverdue={column.id === "overdue"}
            isToday={column.id === "day-0"}
            onToggleStatus={onToggleStatus}
            onEdit={onEdit}
            dateMode={dateMode}
            cardActions={cardActions} blockLabels={blockLabels}
            today={today}
            onReview={column.id === "overdue" ? onReviewOverdue : undefined}
            onNewTask={column.id === "overdue" ? undefined : onNewTask}
          />
        </DndContext>
        {confirmPostpone}
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        {/* Outer div: constrained height, vertical scroll only — sticky headers stick here */}
        <div className="flex-1 overflow-y-auto">
          {/* Inner div: horizontal scroll; overflow-y:clip avoids creating a vertical scroll context */}
          <div className="overflow-x-auto px-6 py-5" style={{ overflowY: "clip" }}>
            <div className="flex items-start gap-[10px]">
              {/* Left arrow mini-column */}
              <div className="flex w-7 shrink-0 items-center justify-center">
                <button
                  type="button"
                  onClick={() => setPageStart((p) => Math.max(0, p - 1))}
                  disabled={!canGoBack}
                  className="flex h-7 w-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-accent hover:text-foreground transition-colors disabled:opacity-20 disabled:pointer-events-none"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              </div>

              {/* Columns area */}
              <div className="flex gap-[10px] min-w-0">
                {/* Inbox — tasks with no date */}
                {showInbox && (
                  <KanbanColumnView
                    column={inboxColumn}
                    onToggleStatus={onToggleStatus}
                    onEdit={onEdit}
                    dateMode={dateMode}
                    cardActions={cardActions} blockLabels={blockLabels}
                    today={today}
                    onNewTask={onNewTask}
                  />
                )}

                {/* Overdue — always visible when it has tasks */}
                {showOverdue && (
                  <KanbanColumnView
                    column={overdueColumn}
                    isOverdue
                    onToggleStatus={onToggleStatus}
                    onEdit={onEdit}
                    dateMode={dateMode}
                    cardActions={cardActions} blockLabels={blockLabels}
                    today={today}
                    onReview={onReviewOverdue}
                  />
                )}

                {/* Paginated day columns */}
                {visibleDayColumns.map((column) => (
                  <KanbanColumnView
                    key={column.id}
                    column={column}
                    isToday={column.id === "day-0"}
                    onToggleStatus={onToggleStatus}
                    onEdit={onEdit}
                    dateMode={dateMode}
                    cardActions={cardActions} blockLabels={blockLabels}
                    today={today}
                    onNewTask={onNewTask}
                  />
                ))}
              </div>

              {/* Right arrow mini-column */}
              <div className="flex w-7 shrink-0 items-center justify-center">
                <button
                  type="button"
                  onClick={() => setPageStart((p) => Math.min(TOTAL_DAYS - VISIBLE_DAYS, p + 1))}
                  disabled={!canGoForward}
                  className="flex h-7 w-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-accent hover:text-foreground transition-colors disabled:opacity-20 disabled:pointer-events-none"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <DragOverlay>
          {activeTask && (
            <TaskCard
              task={activeTask}
              onToggleStatus={onToggleStatus}
              onEdit={onEdit}
              isDragOverlay
              dateMode={dateMode}
            />
          )}
        </DragOverlay>
      </DndContext>

      {confirmPostpone}
    </div>
  )
}
