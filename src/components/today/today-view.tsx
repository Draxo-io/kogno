"use client"

import { FocusToday } from "@/components/focus/focus-today"
import { FOCUS_CHANGED } from "@/components/focus/focus-api"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { DndContext, type SensorDescriptor, type SensorOptions } from "@dnd-kit/core"
import { useRouter } from "next/navigation"
import { CalendarClock, FileText, PencilLine, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { toast } from "@/components/toaster"
import { TaskCard } from "@/components/tasks/task-card"
import { TaskDialog } from "@/components/tasks/task-dialog"
import { ReviewOverdue, overdueTasks } from "@/components/tasks/review-overdue"
import { PlanBand, PLAN_DAYS } from "./plan-band"
import { addDaysTo } from "@/lib/follow-ups"
import { OnboardingCard } from "@/components/onboarding/onboarding-card"
import { NoteFormDialog, type NoteFormData } from "@/components/notes/note-form-dialog"
import { AgendaStateButton, MeetingRow, NowLine, ScheduleList } from "@/components/notes/meetings-tab"
import { openQuickCapture, TASKS_CHANGED_EVENT } from "@/components/quick-capture"
import { useTasks, useProjects, usePeople } from "@/hooks/use-tasks"
import { useTaskDialogActions } from "@/hooks/use-task-dialog-actions"
import { useDayChange } from "@/hooks/use-day-change"
import { useKeyboardInset } from "@/hooks/use-keyboard-inset"
import { useOpenMeeting } from "@/hooks/use-open-meeting"
import { todayTasks } from "@/lib/today-tasks"
import { durationLabel, minutesUntil } from "@/lib/meeting-labels"
import { cn } from "@/lib/utils"
import type { TaskWithRelations } from "@/types/task"
import type { UpcomingMeeting } from "@/server/services/meetings"

/**
 * HOME-01 — Today, the page the app opens on: today's tasks (and the overdue
 * ones) on the left, the meetings on the right (the last 3, to write their
 * minutes, the red "now" line, then the next ones this week). Quick actions
 * create a task, minutes or an agenda without a calendar event. One request
 * for the tasks (/api/tasks?until=<today + 5>, for the plan band too) and one for the meetings
 * (/api/calendar/home); the pickers load only when a dialog opens.
 */

interface HomeMeetings {
  recent: UpcomingMeeting[]
  upcoming: UpcomingMeeting[]
  today?: string
  error?: string
}

const REFRESH_MS = 5 * 60_000
/** The cards are the Kanban's (they register as draggable); nothing is dragged here. */
const NO_SENSORS: SensorDescriptor<SensorOptions>[] = []

function longDate(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
}

export function TodayView() {
  const router = useRouter()
  const day = useDayChange()
  const { tasks, loading: tasksLoading, toggleStatus, toggleStar, applyTask, removeTask, refetch } = useTasks({ url: `/api/tasks?until=${addDaysTo(day, PLAN_DAYS - 1)}` })
  const [meetings, setMeetings] = useState<HomeMeetings | null>(null)
  const [now, setNow] = useState(() => new Date())
  const { open: openMeeting, openingId } = useOpenMeeting()

  // Dialogs (their pickers load the first time one opens).
  const [dialogsReady, setDialogsReady] = useState(false)
  const [taskOpen, setTaskOpen] = useState(false)
  const [editing, setEditing] = useState<TaskWithRelations | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [noteMode, setNoteMode] = useState<"note" | "draft" | null>(null)
  const [fabOpen, setFabOpen] = useState(false)
  // TDY-02: the tasks shown in the Focus rows, left out of the list below
  // (undefined until the rows are read, null when they couldn't be).
  const [focusIds, setFocusIds] = useState<string[] | null | undefined>(undefined)

  const loadMeetings = useCallback(async () => {
    try {
      const res = await fetch("/api/calendar/home")
      const data = await res.json().catch(() => ({}))
      setMeetings({ recent: data.recent ?? [], upcoming: data.upcoming ?? [], today: data.today, error: data.error ?? (res.ok ? undefined : "api_error") })
      setNow(new Date())
    } catch {
      setMeetings((m) => m ?? { recent: [], upcoming: [], error: "api_error" })
    }
  }, [])

  useEffect(() => {
    loadMeetings()
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") loadMeetings() }, REFRESH_MS)
    const tick = setInterval(() => setNow(new Date()), 60_000)
    window.addEventListener("kogno:calendar-changed", loadMeetings)
    return () => {
      clearInterval(timer)
      clearInterval(tick)
      window.removeEventListener("kogno:calendar-changed", loadMeetings)
    }
  }, [loadMeetings])

  // A task captured from "+ Task" (the quick capture sheet) shows up here.
  useEffect(() => {
    window.addEventListener(TASKS_CHANGED_EVENT, refetch)
    return () => window.removeEventListener(TASKS_CHANGED_EVENT, refetch)
  }, [refetch])

  const list = useMemo(() => todayTasks(focusIds?.length ? tasks.filter((t) => !focusIds.includes(t.id)) : tasks, day), [tasks, day, focusIds])
  const listLoading = tasksLoading || focusIds === undefined

  // A task created, moved or edited may enter or leave a focus row.
  const seenTasks = useRef<TaskWithRelations[] | null>(null)
  useEffect(() => {
    if (tasksLoading) return
    const first = seenTasks.current === null
    seenTasks.current = tasks
    if (first) return
    const timer = setTimeout(() => window.dispatchEvent(new Event(FOCUS_CHANGED)), 500)
    return () => clearTimeout(timer)
  }, [tasks, tasksLoading])
  const overdue = useMemo(() => overdueTasks(list.tasks, day), [list.tasks, day])

  const complete = useCallback((id: string, status: "DONE" | "NOT_DONE", name?: string) => {
    const save = (s: "DONE" | "NOT_DONE") => void toggleStatus(id, s).then(() => window.dispatchEvent(new Event(FOCUS_CHANGED)))
    save(status)
    if (status !== "DONE") return
    const title = name ?? tasks.find((t) => t.id === id)?.title ?? "Task"
    toast({ message: `Done · ${title}`, actions: [{ label: "Undo", onClick: () => save("NOT_DONE") }] })
  }, [toggleStatus, tasks])

  const openTask = useCallback((task: TaskWithRelations) => { setDialogsReady(true); setEditing(task); setTaskOpen(true) }, [])
  // A focus row can hold a task planned further ahead than this page loads.
  const openFocusTask = useCallback(async (id: string) => {
    const known = tasks.find((t) => t.id === id)
    if (known) return openTask(known)
    const res = await fetch(`/api/tasks/${id}`).catch(() => null)
    if (res?.ok) openTask(await res.json())
    else toast({ message: "Couldn't open the task" })
  }, [tasks, openTask])
  const completeFocusTask = useCallback((id: string, title: string) => complete(id, "DONE", title), [complete])
  const closeTask = useCallback(() => { setTaskOpen(false); setEditing(null) }, [])
  const dialogActions = useTaskDialogActions({ close: closeTask, onCreated: applyTask, onChanged: applyTask, onRemoved: removeTask, refresh: refetch })

  const newNote = (mode: "note" | "draft") => { setFabOpen(false); setDialogsReady(true); setNoteMode(mode) }
  const newTask = () => { setFabOpen(false); openQuickCapture("task") }

  // Single-flight: a double click on Save creates one note (note-form-dialog pattern).
  const creatingNote = useRef(false)
  const createNote = async (data: NoteFormData) => {
    if (creatingNote.current) return
    creatingNote.current = true
    try {
      const res = await fetch("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }).catch(() => null)
      if (!res?.ok) {
        toast({ message: "Couldn't create the note. Try again." })
        return
      }
      const note = await res.json()
      setNoteMode(null)
      router.push(`/notes/${note.id}?new=1`)
    } finally {
      creatingNote.current = false
    }
  }

  // MOB-02: the FAB must not float over a composer lifted above the keyboard.
  const keyboardOpen = useKeyboardInset() > 0

  const today = meetings?.today ?? day
  const next = meetings?.upcoming.find((m) => m.date === today && !m.allDay && m.status !== "ended") ?? null
  const rowProps = (m: UpcomingMeeting) => ({ opening: openingId === m.eventId, onOpen: () => openMeeting(m.eventId, m.agenda.noteId) })

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pb-24 pt-4 md:px-7 md:pb-8 md:pt-6" data-testid="today-view">
      {/* ── Header ── */}
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-[22px] font-semibold tracking-tight md:text-[24px]">Today</h1>
        <span className="text-[13px] text-muted-foreground" suppressHydrationWarning>{longDate(day)}</span>
        <div className="ml-auto hidden items-center gap-1.5 md:flex">
          <Button size="sm" variant="outline" onClick={newTask}><Plus className="h-3.5 w-3.5" /> Task</Button>
          <Button size="sm" variant="outline" onClick={() => newNote("note")}><FileText className="h-3.5 w-3.5" /> Minutes</Button>
          <Button size="sm" variant="outline" onClick={() => newNote("draft")}><PencilLine className="h-3.5 w-3.5" /> Agenda</Button>
        </div>
      </div>

      <OnboardingCard onNewNote={newNote} />

      {next && <NextMeetingCard meeting={next} now={now} {...rowProps(next)} />}

      {/* TDY-01: replan the overdue next to the coming days, without Tasks */}
      {!tasksLoading && <PlanBand tasks={tasks} today={day} onOpen={openTask} onMoved={refetch} />}

      {/* FOC-01: time for projects, not more tasks */}
      <FocusToday onTasks={setFocusIds} onToggleTask={completeFocusTask} onOpenTask={openFocusTask} />

      <div className="grid gap-4 md:grid-cols-[1fr_1.15fr] md:items-start">
        {/* ── Tasks ── */}
        <section className="rounded-xl border bg-card p-3 md:p-4" data-testid="today-tasks">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground" data-testid="today-tasks-title">
              Tasks{!listLoading && ` · ${list.today} today${list.overdue ? ` · ${list.overdue} overdue` : ""}${focusIds?.length ? ` · ${focusIds.length} in focus` : ""}`}
            </h2>
            {overdue.length > 0 && (
              <button type="button" className="min-h-8 text-[12.5px] font-medium text-primary hover:underline" onClick={() => setReviewOpen(true)}>
                Review overdue →
              </button>
            )}
          </div>
          {listLoading ? (
            <div className="space-y-2" aria-label="Loading tasks">
              {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[58px] w-full rounded-[11px]" />)}
            </div>
          ) : list.tasks.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{focusIds?.length ? "Nothing outside your focus today." : "Nothing for today."}</p>
          ) : (
            <DndContext sensors={NO_SENSORS}>
              <div className="flex flex-col gap-1.5 [&_[data-testid=task-card]]:!cursor-pointer">
                {list.tasks.map((t) => (
                  <TaskCard key={t.id} task={t} today={day} inTodayColumn onToggleStar={toggleStar} onToggleStatus={complete} onEdit={openTask} />
                ))}
              </div>
            </DndContext>
          )}
          <div className="mt-2 flex justify-end">
            <Link href="/tasks" className="inline-flex min-h-8 items-center text-[12.5px] font-medium text-primary hover:underline">All tasks →</Link>
          </div>
        </section>

        {/* ── Meetings ── */}
        <section className="rounded-xl border bg-card p-3 md:p-4" data-testid="today-meetings">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Meetings</h2>
            <Link href="/notes" className="inline-flex min-h-8 items-center text-[12.5px] font-medium text-primary hover:underline">All meetings →</Link>
          </div>
          <MeetingsCardBody meetings={meetings} today={today} now={now} rowProps={rowProps} />
        </section>
      </div>

      {/* ── Phones: + opens Task · Minutes · Agenda ── */}
      {!keyboardOpen && <div className="fixed right-4 z-50 flex flex-col items-end gap-2 md:hidden" style={{ bottom: "calc(72px + env(safe-area-inset-bottom))" }}>
        {fabOpen && (
          <div className="flex flex-col items-end gap-2" data-testid="today-fab-menu">
            {([["+ Task", newTask], ["+ Minutes", () => newNote("note")], ["+ Agenda", () => newNote("draft")]] as const).map(([label, onClick]) => (
              <button key={label} type="button" onClick={onClick} className="min-h-10 rounded-full border bg-background px-4 text-[13px] font-medium shadow-md">
                {label}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          aria-label={fabOpen ? "Close" : "Create"}
          aria-expanded={fabOpen}
          onClick={() => setFabOpen((v) => !v)}
          className="flex h-[50px] w-[50px] items-center justify-center rounded-full bg-[var(--brand)] text-white shadow-[var(--brand-fab-shadow)] transition-transform active:scale-95"
        >
          {fabOpen ? <X className="h-6 w-6" /> : <Plus className="h-6 w-6" />}
        </button>
      </div>}

      <ReviewOverdue open={reviewOpen} onClose={() => setReviewOpen(false)} tasks={overdue} today={day} onApplied={() => refetch()} />

      {dialogsReady && (
        <TodayDialogs
          taskOpen={taskOpen}
          editing={editing}
          onCloseTask={closeTask}
          dialogActions={dialogActions}
          onToggleStatus={(id, current) => complete(id, current === "DONE" ? "NOT_DONE" : "DONE")}
          onChanged={applyTask}
          onRemoved={removeTask}
          noteMode={noteMode}
          onCloseNote={() => setNoteMode(null)}
          onCreateNote={createNote}
        />
      )}
    </div>
  )
}

/** The pickers (projects, people) load only once a dialog is wanted. */
function TodayDialogs({ taskOpen, editing, onCloseTask, dialogActions, onToggleStatus, onChanged, onRemoved, noteMode, onCloseNote, onCreateNote }: {
  taskOpen: boolean
  editing: TaskWithRelations | null
  onCloseTask: () => void
  dialogActions: ReturnType<typeof useTaskDialogActions>
  onToggleStatus: (id: string, currentStatus: string) => void
  onChanged: (task: TaskWithRelations) => void
  onRemoved: (id: string) => void
  noteMode: "note" | "draft" | null
  onCloseNote: () => void
  onCreateNote: (data: NoteFormData) => Promise<void>
}) {
  const projects = useProjects()
  const people = usePeople()
  return (
    <>
      <TaskDialog
        open={taskOpen}
        onClose={onCloseTask}
        onSave={dialogActions.onSave}
        onCancel={dialogActions.onCancel}
        onWorkedOn={dialogActions.onWorkedOn}
        onToggleStatus={onToggleStatus}
        onChanged={onChanged}
        onRemoved={onRemoved}
        onCreated={onChanged}
        task={editing}
        projects={projects}
        people={people}
      />
      <NoteFormDialog open={noteMode === "note"} mode="note" onClose={onCloseNote} onSave={onCreateNote} projects={projects} people={people} />
      <NoteFormDialog open={noteMode === "draft"} mode="draft" onClose={onCloseNote} onSave={onCreateNote} projects={projects} people={people} />
    </>
  )
}

type MeetingRowProps = (m: UpcomingMeeting) => { opening: boolean; onOpen: () => void }

function MeetingsCardBody({ meetings, today, now, rowProps }: { meetings: HomeMeetings | null; today: string; now: Date; rowProps: MeetingRowProps }) {
  if (!meetings) {
    return (
      <div className="space-y-2" aria-label="Loading meetings">
        {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[52px] w-full rounded-lg" />)}
      </div>
    )
  }
  if (meetings.error === "scope_missing" || meetings.error === "no_account") {
    return (
      <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
        <CalendarClock className="h-8 w-8 opacity-30" />
        <p>Connect Google Calendar to see your meetings here.</p>
        <Link href="/notes" className="font-medium text-primary hover:underline">Connect in Meetings →</Link>
      </div>
    )
  }
  const { recent, upcoming } = meetings
  if (recent.length === 0 && upcoming.length === 0) {
    return <p className="py-6 text-center text-sm text-muted-foreground">{meetings.error ? "Couldn't read the calendar right now." : "No meetings this week."}</p>
  }
  const groups = homeScheduleGroups([...recent, ...upcoming], today)
  return (
    <>
      {/* Desktop: Recent · now · Next. */}
      <div className="hidden md:block" data-testid="today-meetings-list">
        {recent.length > 0 && (
          <>
            <h3 className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Recent</h3>
            <div className="overflow-hidden rounded-lg border">
              {recent.map((m, i) => <MeetingRow key={m.eventId} meeting={m} first={i === 0} showWeekday={m.date !== today} now={now} {...rowProps(m)} />)}
            </div>
          </>
        )}
        <div className="my-2"><NowLine /></div>
        {upcoming.length > 0 && (
          <>
            <h3 className="mb-1 text-[10.5px] font-semibold uppercase tracking-wider text-muted-foreground">Next</h3>
            <div className="overflow-hidden rounded-lg border">
              {upcoming.map((m, i) => <MeetingRow key={m.eventId} meeting={m} first={i === 0} showWeekday={m.date !== today} now={now} {...rowProps(m)} />)}
            </div>
          </>
        )}
      </div>
      {/* Phones: the Schedule blocks of Notes → Meetings. */}
      <div className="space-y-4 md:hidden" data-testid="today-meetings-schedule">
        <ScheduleList groups={groups} today={today} now={now} rowProps={rowProps} />
      </div>
    </>
  )
}

/** Recent and next meetings by calendar day (an all-day event still running counts for today). */
export function homeScheduleGroups(meetings: UpcomingMeeting[], today: string): { date: string; meetings: UpcomingMeeting[] }[] {
  const byDate = new Map<string, UpcomingMeeting[]>()
  for (const m of meetings) {
    const date = m.allDay && m.date < today ? today : m.date
    byDate.set(date, [...(byDate.get(date) ?? []), m])
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, list]) => ({ date, meetings: list }))
}

/** Phones: today's next meeting, on top ("In 1 h 49 · 17:30"). */
function NextMeetingCard({ meeting: m, now, opening, onOpen }: { meeting: UpcomingMeeting; now: Date; opening: boolean; onOpen: () => void }) {
  const until = minutesUntil(m.start, now)
  const when = m.status === "in_progress" || until <= 0 ? `Now · until ${m.endTime}` : `In ${durationLabel(until)} · ${m.time}`
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen() } }}
      className={cn("mb-4 flex items-center gap-3 rounded-xl bg-primary/10 px-3 py-3 md:hidden")}
      data-testid="today-next-meeting"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-primary">{when}</div>
        <div className="truncate text-[15px] font-medium">{m.title}</div>
      </div>
      <AgendaStateButton meeting={m} opening={opening} onOpen={onOpen} className="h-9" />
    </div>
  )
}
