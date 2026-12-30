"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CalendarRange, Check, Pause, Pencil, Play, Plus, Star, Timer, X } from "lucide-react"
import { toast } from "@/components/toaster"
import { useProjects } from "@/hooks/use-tasks"
import {
  blockAction, createBlock, deleteBlock, fmtMinutes, FOCUS_CHANGED, liveSeconds, loadFocusDay, modeLabel, notToday, undoNotToday, unitPer,
  type DayBlock, type FocusDay, type FocusTask, type NotTodayResult,
} from "./focus-api"
import { ProjectSelect } from "./project-select"
import { localDayString } from "@/lib/follow-ups"
import { taskAction } from "@/lib/task-api"
import { announceTasksChanged } from "@/lib/tasks-changed"
import { asksStillWorking, StillWorking, WorkedEditor } from "./worked-editor"

/**
 * FOC-04 on Today, "Focus today": the day's quotas from the week's plan (no
 * start time), each with its bar, Start/Pause and the time worked by hand
 * (FOC-05: "Edit time" replaced +15/+30; "Done for today" on Reserved time),
 * and the project's tasks of today, done in it; each goal
 * against its period; the reviews due. With no plan for the week, a call to
 * plan it.
 *
 * TDY-02: the rows tell which focus can be left for another day. The ones
 * with a deadline or a starred task come first and show those tasks; the
 * rest are under "Can wait", their tasks folded. "Not today" sends a focus to
 * the project's next day. `onTasks` gives Today the ids shown here (null when
 * they couldn't be read), so each task is in one place only.
 * Keep in step with the Focus menu (week-plan.tsx).
 */
export interface FocusTodayProps {
  onTasks?: (ids: string[] | null) => void
  onToggleTask?: (id: string, title: string) => void
  onOpenTask?: (id: string) => void
}

/** `block`: the row as it was; its place now says where the focus went. */
type Moved = NotTodayResult & { block: DayBlock }

const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`

export function FocusToday({ onTasks, onToggleTask, onOpenTask }: FocusTodayProps) {
  const [data, setData] = useState<FocusDay | null>(null)
  const [adding, setAdding] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [fixing, setFixing] = useState<string | null>(null)
  /** Ticked here, until the next read leaves them out. */
  const [ticked, setTicked] = useState<string[]>([])
  const [moved, setMoved] = useState<Moved[]>([])
  const moving = useRef(false)
  /** Rows that were already done, and rows that couldn't wait, when first read (see `groups`). */
  const [place, setPlace] = useState<{ day: string; seen: string[]; must: string[]; done: string[] }>({ day: "", seen: [], must: [], done: [] })
  const load = useCallback(() => {
    void loadFocusDay().then((d) => {
      setData(d)
      setTicked([])
      if (d) setPlace((p) => placeRows(p, d))
      onTasks?.(d ? d.blocks.flatMap((b) => (b.todayTasks ?? []).map((t) => t.id)) : null)
    })
  }, [onTasks])
  useEffect(() => {
    load()
    window.addEventListener(FOCUS_CHANGED, load)
    return () => window.removeEventListener(FOCUS_CHANGED, load)
  }, [load])

  const running = data?.blocks.some((b) => b.running)
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(t)
  }, [running])

  if (!data) return null
  const { blocks, focus, reviewsDue } = data
  // The goals without a quota today; the ones with one are in their row.
  const today = new Set(blocks.map((b) => b.project.id))
  const others = focus.filter((f) => !today.has(f.project.id))
  // Starting one pauses the one running: say so, and offer the way back.
  const start = async (b: DayBlock) => {
    const was = blocks.find((o) => o.running && o.id !== b.id)
    const before = Math.round(b.workedSeconds / 60)
    try {
      await blockAction(b.id, { action: "start" })
      setNow(Date.now())
      if (was) toast({
        message: `${b.project.name} started, ${was.project.name} paused`,
        actions: [{ label: `Back to ${was.project.name}`, onClick: () => { void blockAction(b.id, { action: "set_worked", minutes: before }, { quiet: true }).then(() => blockAction(was.id, { action: "start" })).then(() => setNow(Date.now())).catch(fail) } }],
      })
    } catch (e) { fail(e) }
  }
  const act = (id: string, body: Record<string, unknown>) => blockAction(id, body).then(() => setNow(Date.now())).catch((e) => toast({ message: e instanceof Error ? e.message : "Couldn't update the focus" }))
  const fail = (e: unknown) => toast({ message: e instanceof Error ? e.message : "Couldn't update the focus" })
  const tasksOf = (b: DayBlock) => (b.todayTasks ?? []).filter((t) => !ticked.includes(t.id))
  // Rows keep their place while the page is open: when Start sent the row to
  // the top, a second click on the same spot started another project (30/12/2026).
  const mustDo = (b: DayBlock) => place.must.includes(rowKey(b)) || cantWait(b)
  const done = (b: DayBlock) => place.done.includes(rowKey(b)) && b.status === "DONE" && !mustDo(b)
  const movedOf = (b: DayBlock) => moved.find((m) => m.block === b)
  const at = (b: DayBlock) => { const i = place.seen.indexOf(rowKey(b)); return i < 0 ? Infinity : i }
  const rows = [...blocks, ...moved.map((m) => m.block)].map((b, i) => ({ b, i })).sort((x, y) => (at(x.b) === at(y.b) ? x.i - y.i : at(x.b) - at(y.b))).map((x) => x.b)
  const groups = [
    { key: "must", title: null, rows: rows.filter(mustDo) },
    { key: "wait", title: "Can wait: no deadline or star today", rows: rows.filter((b) => !mustDo(b) && !done(b)) },
    { key: "done", title: "Done for today", rows: rows.filter(done) },
  ].filter((g) => g.rows.length)
  const tick = (t: FocusTask) => { setTicked((l) => [...l, t.id]); onToggleTask?.(t.id, t.title) }
  const star = (t: FocusTask) => taskAction(t.id, t.starred ? "unstar" : "star").then(() => { load(); announceTasksChanged() }).catch(fail)
  // Single-flight: a double click must not move it twice.
  const once = async (run: () => Promise<void>) => {
    if (moving.current) return
    moving.current = true
    try { await run() } catch (e) { fail(e) } finally { moving.current = false }
  }
  const leave = (b: DayBlock) => once(async () => { const r = await notToday(b.id); setMoved((l) => [...l, { ...r, block: b }]) })
  const back = (m: Moved) => once(async () => { await undoNotToday(m.undo); setMoved((l) => l.filter((x) => x !== m)) })
  if (!blocks.length && !focus.length && !adding && !moved.length) {
    return (
      <div className="mb-4 flex items-center gap-2 text-[12.5px] text-muted-foreground" data-testid="focus-today-empty">
        <Timer className="h-3.5 w-3.5" /> Give your projects time instead of task lists:
        <Link href="/goals" className="text-[var(--brand)] hover:underline">set a goal</Link>
      </div>
    )
  }
  return (
    <section className="mb-4 rounded-xl border bg-card p-3 md:p-4" data-testid="focus-today">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Link href="/focus" className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground">Focus today</Link>
        {!adding && <button type="button" onClick={() => setAdding(true)} className="inline-flex items-center gap-1 text-[12.5px] font-medium text-primary hover:underline"><Plus className="h-3.5 w-3.5" /> Extra</button>}
      </div>
      {adding && <AddBlock onDone={() => setAdding(false)} />}
      {data.weekPlanned === false && !adding && (
        <Link href="/focus" data-testid="plan-week" className="mb-2 flex items-center gap-2 rounded-lg border border-dashed border-[var(--brand)]/40 px-3 py-2 text-[13px] text-[var(--brand)] hover:bg-[var(--brand-tint)]">
          <CalendarRange className="h-4 w-4" /> Plan this week&apos;s focus
        </Link>
      )}
      {blocks.length === 0 && !adding && data.weekPlanned !== false && !moved.length && <p className="text-[12.5px] text-muted-foreground">Nothing planned for today.</p>}
      {/* TDY-01: one row per quota, all the same shape (a grid of cards
          stretched every card of a row to the tallest one). */}
      {groups.map((g, gi) => (
      <div key={g.key} data-testid={`focus-group-${g.key}`} className={gi > 0 ? "mt-2 border-t border-[var(--shell-line)] pt-2.5" : ""}>
      {g.title && <p className="mb-2 text-[12px] text-muted-foreground">{g.title}</p>}
      <div className="divide-y divide-[var(--shell-line)]">
        {g.rows.map((b) => {
          const m = movedOf(b)
          if (m) return <MovedLine key={m.undo.at} moved={m} onUndo={() => back(m)} />
          const worked = Math.round(liveSeconds(b, now) / 60)
          const target = b.targetMinutes
          const pct = target ? Math.min(100, Math.round((worked / target) * 100)) : 100
          const reserved = b.mode === "RESERVED"
          const open = b.status !== "DONE"
          return (
            <div key={b.id} data-testid="focus-block-row" className={`group relative py-2 first:pt-0 last:pb-0 ${open ? "" : "opacity-60"}`}>
              <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-x-4 gap-y-1.5 md:grid-cols-[minmax(120px,190px)_minmax(0,1fr)_232px] lg:grid-cols-[minmax(130px,190px)_minmax(0,1fr)_330px]">
                <Link href={b.href} data-testid="focus-block" className="grid min-w-0 hover:underline-offset-2">
                  <b className="truncate text-[14px] hover:underline">{b.kind === "REVIEW" ? "Review · " : ""}{b.project.name}</b>
                  <span className="truncate text-[11.5px] text-muted-foreground">{b.kind === "REVIEW" ? "Review" : modeLabel(b.mode)}</span>
                </Link>
                <div className="grid min-w-0 gap-1">
                  <span className="h-1.5 overflow-hidden rounded-full bg-[var(--brand-tint)]"><span className="block h-full bg-[var(--brand)]" style={{ width: `${pct}%` }} /></span>
                  <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted-foreground">
                    <span className="tabular-nums">{!open && reserved ? `✓ done · ${fmtMinutes(worked)}` : `${fmtMinutes(worked)} of ${fmtMinutes(target)}`}</span>
                    {b.extraMinutes !== 0 && open && (
                      <span data-testid="focus-block-extra" className={`font-medium ${b.extraMinutes > 0 ? "text-[var(--warning)]" : "text-[var(--worked)]"}`}>
                        {b.extraMinutes > 0 ? `+${b.extraMinutes} min to make up` : `${-b.extraMinutes} min ahead`}
                      </span>
                    )}
                    {b.running && <span className="text-[var(--brand)]">running</span>}
                    {(b.overdue?.count ?? 0) > 0 && (
                      <span data-testid="focus-block-overdue" className={b.overdue.urgent ? "font-medium text-[var(--danger)]" : "text-[var(--warning)]"}>{b.overdue.count} overdue</span>
                    )}
                  </span>
                </div>
                {open && fixing !== b.id ? (
                  <div data-testid="focus-block-actions" className="flex flex-wrap items-center gap-1 text-[12px] md:justify-end">
                    {b.running
                      ? <button type="button" data-testid="quota-pause" onClick={() => act(b.id, { action: "pause" })} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-[var(--brand)] px-2.5 text-white"><Pause className="h-3 w-3" /> Pause</button>
                      : <button type="button" data-testid="quota-start" onClick={() => void start(b)} className="inline-flex min-h-8 items-center gap-1 rounded-md border bg-card px-2.5"><Play className="h-3 w-3" /> {worked ? "Resume" : "Start"}</button>}
                    {reserved && (
                      <button type="button" data-testid="quota-done-today" onClick={() => act(b.id, { action: "end" })}
                        title="The day's work is done: the reserved time is met"
                        className={`inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 ${tasksOf(b).length === 0 && worked > 0 ? "bg-[var(--brand)] text-white" : "border bg-card"}`}><Check className="h-3 w-3" /> Done for today</button>
                    )}
                    <button type="button" data-testid="quota-edit-time" aria-label="Edit time" title="Edit time" onClick={() => setFixing(b.id)} className="inline-flex min-h-8 items-center rounded-md px-1.5 text-muted-foreground hover:bg-[var(--shell-hover)] hover:text-[var(--brand)]"><Pencil className="h-3.5 w-3.5" /></button>
                    {b.status !== "PLANNED" || b.workedSeconds > 0 ? null : b.kind === "FOCUS" ? (
                      <button type="button" data-testid="quota-not-today" title="Move it to the project's next focus day" onClick={() => leave(b)}
                        className="inline-flex min-h-8 items-center rounded-md border bg-card px-2.5">Not today</button>
                    ) : (
                      <button type="button" aria-label="Remove from today" title="Remove from today" onClick={() => deleteBlock(b.id).catch(fail)}
                        className="inline-flex min-h-8 items-center rounded-md px-1 text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
                    )}
                  </div>
                ) : <span />}
              </div>
              <RowTasks tasks={tasksOf(b)} onTick={tick} onOpen={onOpenTask} onStar={star} />
              {asksStillWorking(b, now) && <div className="mt-1.5"><StillWorking block={b} compact onChanged={() => setNow(Date.now())} /></div>}
              {fixing === b.id && (
                <div className="mt-1.5"><WorkedEditor minutes={worked} onClose={() => setFixing(null)} onSave={(m) => blockAction(b.id, { action: "set_worked", minutes: m })} /></div>
              )}
            </div>
          )
        })}
      </div>
      </div>
      ))}
      {(others.length > 0 || reviewsDue.length > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-dashed border-[var(--shell-line)] pt-2.5 text-[12px] text-muted-foreground" data-testid="focus-others">
          {others.length > 0 && <span className="mr-0.5">{blocks.length ? "Not today:" : "Goals:"}</span>}
          {others.map((f) => {
            const pct = f.minutes ? Math.min(100, Math.round((f.worked / f.minutes) * 100)) : 0
            const met = f.worked >= f.minutes
            return (
              <Link key={f.project.id} href={`/projects/${f.project.id}`} className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-0.5 text-foreground hover:border-[var(--brand)]">
                {f.project.name}
                <span className={`tabular-nums ${met ? "text-[var(--worked)]" : "text-muted-foreground"}`}>{fmtMinutes(f.worked)} / {fmtMinutes(f.minutes)} {unitPer(f.unit)}</span>
                <span className="inline-block h-1 w-8 overflow-hidden rounded-full bg-[var(--shell-line)]"><span className={`block h-full ${met ? "bg-[var(--worked)]" : "bg-muted-foreground/50"}`} style={{ width: `${pct}%` }} /></span>
              </Link>
            )
          })}
          {reviewsDue.map((r) => (
            <button key={r.project.id} type="button" onClick={() => createBlock({ projectId: r.project.id, kind: "REVIEW" }).catch((e) => toast({ message: e.message }))}
              className="ml-1 text-[var(--warning)] hover:underline">Review {r.project.name} due · plan it</button>
          ))}
        </div>
      )}
    </section>
  )
}

function MovedLine({ moved: m, onUndo }: { moved: Moved; onUndo: () => void }) {
  return (
    <p data-testid="focus-moved" className="flex min-h-[52px] flex-wrap items-center gap-x-2 gap-y-1 py-2 text-[12.5px] text-muted-foreground">
      <span>
        {m.block.project.name} moved to {shortDay(m.to)}{m.moved ? `, with ${plural(m.moved, "task")}` : ""}.
        {m.urgent > 0 && <span className="font-medium text-[var(--danger)]"> {plural(m.urgent, "urgent task")} {m.urgent === 1 ? "keeps its" : "keep their"} day.</span>}
      </span>
      <button type="button" onClick={onUndo} className="min-h-8 font-medium text-primary hover:underline">Undo</button>
    </p>
  )
}

const rowKey = (b: DayBlock) => `${b.project.id}|${b.kind}`
const cantWait = (b: DayBlock) => !!b.overdue?.urgent || (b.todayTasks ?? []).some((t) => t.urgent)

/** Notes where each row goes the first time it is read that day; later reads don't move it down. */
export function placeRows(p: { day: string; seen: string[]; must: string[]; done: string[] }, d: FocusDay) {
  const old = p.day === d.day ? p : { day: d.day, seen: [], must: [], done: [] }
  const fresh = d.blocks.filter((b) => !old.seen.includes(rowKey(b)))
  return {
    day: d.day,
    seen: [...old.seen, ...fresh.map(rowKey)],
    must: [...old.must, ...d.blocks.filter((b) => cantWait(b) && !old.must.includes(rowKey(b))).map(rowKey)],
    done: [...old.done, ...fresh.filter((b) => b.status === "DONE").map(rowKey)],
  }
}

/** The row's tasks (TDY-02): what can't wait in sight, the others folded. */
function RowTasks({ tasks, onTick, onOpen, onStar }: { tasks: FocusTask[]; onTick: (t: FocusTask) => void; onOpen?: (id: string) => void; onStar: (t: FocusTask) => void }) {
  const [open, setOpen] = useState(false)
  if (!tasks.length) return null
  const urgent = tasks.filter((t) => t.urgent)
  const rest = tasks.filter((t) => !t.urgent)
  const line = (t: FocusTask) => (
    <li key={t.id} data-testid="focus-task" data-urgent={t.urgent || undefined} className="flex items-start gap-2.5 py-1">
      <button type="button" aria-label={`Mark as done: ${t.title}`} onClick={() => onTick(t)} className="-m-1.5 shrink-0 p-1.5">
        <span className="mt-[2px] block h-[15px] w-[15px] rounded-[4px] border-[1.5px] border-[var(--card-check)] hover:border-[var(--brand)]" />
      </button>
      <button type="button" onClick={() => onOpen?.(t.id)} className="min-w-0 flex-1 text-left text-[13px] leading-snug hover:underline">
        {t.title}
        {t.deadline && t.due && (
          <span className={`ml-2 text-[12px] font-medium ${t.deadline === "today" ? "text-[var(--danger)]" : "text-[var(--warning)]"}`}>{dueLabel(t)}</span>
        )}
        {(t.project || t.routine) && <span className="ml-2 text-[11.5px] text-muted-foreground">{[t.project, t.routine && "Routine"].filter(Boolean).join(" · ")}</span>}
      </button>
      <button type="button" aria-label={`${t.starred ? "Remove the star" : "Mark as important"}: ${t.title}`} aria-pressed={t.starred} title={t.starred ? "Important" : "Mark as important"}
        onClick={() => onStar(t)} className={`-m-1.5 shrink-0 p-1.5 hover:text-[var(--star)] ${t.starred ? "text-[var(--star)]" : "text-[var(--ink-ghost)]"}`}>
        <Star className="mt-[2px] h-[14px] w-[14px]" style={{ fill: t.starred ? "currentColor" : "none" }} />
      </button>
    </li>
  )
  return (
    <div className="mt-1.5 md:pl-[calc(min(190px,24%)+16px)]">
      {urgent.length > 0 && <ul>{urgent.map(line)}</ul>}
      {rest.length > 0 && (
        <button type="button" data-testid="focus-more" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-7 text-[12px] text-primary hover:underline">
          {open ? "Hide the ones that can wait" : `${rest.length}${urgent.length ? " more" : ""} ${rest.length === 1 ? "task" : "tasks"} for today, can wait`}
        </button>
      )}
      {open && <ul>{rest.map(line)}</ul>}
    </div>
  )
}

/** "due today", "due Fri 25 Dec" (past), "due Wed 30 Dec, no focus before then". */
function dueLabel(t: FocusTask) {
  if (t.deadline === "last") return `due ${shortDay(t.due!)}, no focus before then`
  return t.due === localDayString() ? "due today" : `due ${shortDay(t.due!)}`
}

/** An extra quota today, outside the week's plan: a project (picked with search) or a review of it. */
function AddBlock({ onDone }: { onDone: () => void }) {
  const projects = useProjects()
  const [projectId, setProjectId] = useState("")
  const [minutes, setMinutes] = useState(60)
  const [kind, setKind] = useState<"FOCUS" | "REVIEW">("FOCUS")
  const busy = useRef(false)
  return (
    <form data-testid="focus-add" className="mb-3 flex flex-wrap items-center gap-2 text-[13px]"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy.current || !projectId) return
        busy.current = true
        try {
          await createBlock({ projectId, minutes, kind })
          onDone()
        } catch (err) {
          toast({ message: err instanceof Error ? err.message : "Couldn't add it" })
        } finally {
          busy.current = false
        }
      }}>
      <ProjectSelect id="focus-add-project" projects={projects} value={projectId} onChange={setProjectId} className="flex-1" />
      <select id="focus-add-kind" value={kind} onChange={(e) => { const k = e.target.value as "FOCUS" | "REVIEW"; setKind(k); setMinutes(k === "REVIEW" ? 30 : 60) }} className="h-9 rounded-md border bg-background px-2">
        <option value="FOCUS">Focus</option><option value="REVIEW">Review</option>
      </select>
      <select id="focus-add-minutes" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className="h-9 rounded-md border bg-background px-2">
        {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{fmtMinutes(m)}</option>)}
      </select>
      <button type="button" onClick={onDone} className="h-9 rounded-md px-2 text-muted-foreground hover:text-foreground">Cancel</button>
      <button type="submit" disabled={!projectId} className="h-9 rounded-md bg-[var(--brand)] px-3 font-medium text-white disabled:opacity-50">Add</button>
    </form>
  )
}
