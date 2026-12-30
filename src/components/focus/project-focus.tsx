"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { ChevronDown, ChevronUp, GripVertical, Pause, Pencil, Play, Square, Timer } from "lucide-react"
import { toast } from "@/components/toaster"
import type { TaskWithRelations } from "@/types/task"
import {
  blockAction, createBlock, fmtClock, fmtMinutes, FOCUS_CHANGED, liveSeconds, loadProjectFocus, unitLabel, unitPer,
  type FocusBlockView,
} from "./focus-api"
import { FocusEditor } from "./focus-editor"
import { asksStillWorking, StillWorking, WorkedEditor } from "./worked-editor"
import { localDayString } from "@/lib/follow-ups"
import { byRank, NEW_TASK_RANK, ranksForMove, type Ranked } from "@/lib/task-rank"

/**
 * FOC-01 + TSK-22, the project's queue during a block: every open task of the
 * project and its sub-projects. The next step of each track first (TRK-02),
 * then the overdue, then today's, then the rest in the hidden order (`rank`,
 * moved with ▲/▼ or by dragging; dates don't change it). A routine shows only
 * its current occurrence; the future ones are counted, not listed. Pure.
 */
export function focusQueue(tasks: TaskWithRelations[], today = localDayString(), ranks: Record<string, number> = {}) {
  const all = tasks.filter((t) => t.status !== "DONE" && !t.assigneePersonId)
  // TRK-02: one line per active track, its next step (the page's own task
  // list isn't filtered by /api/tasks, so the rule is applied here too).
  const nextStep = new Map<string, TaskWithRelations>()
  for (const t of all) {
    if (!t.trackId || t.track?.status === "PAUSED") continue
    const prev = nextStep.get(t.trackId)
    if (!prev || (t.trackOrder ?? 0) < (prev.trackOrder ?? 0)) nextStep.set(t.trackId, t)
  }
  const tracks = [...nextStep.values()].sort((a, b) => (a.track?.name ?? "").localeCompare(b.track?.name ?? ""))
  const day = (t: TaskWithRelations) => (t.scheduledDate ?? "").slice(0, 10)
  const ranked = (t: TaskWithRelations): Ranked => ({ id: t.id, rank: ranks[t.id] ?? t.rank ?? NEW_TASK_RANK, createdAt: t.createdAt })
  const order = (a: TaskWithRelations, b: TaskWithRelations) => byRank(ranked(a), ranked(b))

  // One line per routine: its latest occurrence up to today; later ones wait for their day.
  const routineShown = new Map<string, TaskWithRelations>()
  let hiddenRoutine = 0
  for (const t of all) {
    if (t.trackId || !t.routineId) continue
    if (!day(t) || day(t) > today) { hiddenRoutine++; continue }
    const prev = routineShown.get(t.routineId)
    if (prev) hiddenRoutine++
    if (!prev || day(t) > day(prev)) routineShown.set(t.routineId, t)
  }
  const open = all.filter((t) => !t.trackId && (!t.routineId || routineShown.get(t.routineId) === t))
  const overdue = open.filter((t) => day(t) && day(t) < today).sort((a, b) => day(a).localeCompare(day(b)) || order(a, b))
  const todays = open.filter((t) => day(t) === today).sort(order)
  const upNext = open.filter((t) => !day(t) || day(t) > today).sort(order)
  return { tracks, overdue, today: todays, upNext, hiddenRoutine, ranked }
}

const REVIEW_QUESTIONS = [
  "How is it going? One sentence of status.",
  "What is stuck, and why?",
  "The next 3 moves (add them as tasks below).",
]

/**
 * FOC-04, under the project title: "Goal 1 h / week · 40 min this week ·
 * Edit", "This week's plan gives 30 min" when the plan is short, or "In focus
 * through <parent>", or "No goal · Set a goal"; and "Start a block" (a block
 * of this project, now). Keep in step with the Goals menu (goals-list.tsx).
 */
export function ProjectFocusLine({ projectId }: { projectId: string }) {
  const router = useRouter()
  const [data, setData] = useState<Awaited<ReturnType<typeof loadProjectFocus>>>(null)
  const [editing, setEditing] = useState(false)
  const busy = useRef(false)
  const load = useCallback(() => { void loadProjectFocus(projectId).then(setData) }, [projectId])
  useEffect(() => {
    load()
    window.addEventListener(FOCUS_CHANGED, load)
    return () => window.removeEventListener(FOCUS_CHANGED, load)
  }, [load])

  const start = async () => {
    if (busy.current) return
    busy.current = true
    try {
      const b = await createBlock({ projectId })
      await blockAction(b.id, { action: "start" })
      router.push(b.href)
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't start the block" })
    } finally {
      busy.current = false
    }
  }
  if (!data) return null
  const f = data.focus
  return (
    <div data-testid="focus-line" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-muted-foreground">
      <Timer className="h-3.5 w-3.5" />
      {f ? (
        <span data-testid="project-focus-tag" className="rounded-full bg-[var(--brand-tint)] px-2 py-[1px] font-medium text-[var(--brand)]">
          Goal {fmtMinutes(f.minutes)} / {unitLabel(f.unit)} · {fmtMinutes(f.worked)} {unitPer(f.unit)}
        </span>
      ) : data.coveredBy ? (
        <span>In focus through <Link href={`/projects/${data.coveredBy.id}`} className="text-foreground hover:underline">{data.coveredBy.name}</Link></span>
      ) : (
        <span data-testid="project-no-focus" className="rounded-full bg-[var(--postponed-tint)] px-2 py-[1px] font-medium text-[var(--warning)]">No goal</span>
      )}
      {f?.week.short && <Link href="/focus" className="text-[var(--warning)] hover:underline">{f.week.planned ? `this week's plan gives ${fmtMinutes(f.week.planned)}` : "not in this week's plan"}</Link>}
      <button type="button" onClick={() => setEditing(true)} className="text-[var(--brand)] hover:underline">{f ? "Edit" : "Set a goal"}</button>
      <span className="flex-1" />
      <button type="button" data-testid="focus-start-now" onClick={start} className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-foreground hover:bg-accent"><Play className="h-3 w-3" /> Start a block</button>
      {editing && <FocusEditor projectId={projectId} onClose={() => { setEditing(false); load() }} />}
    </div>
  )
}

/**
 * FOC-01: the page of a block (?block=<id>) — the focus page, or the project
 * page for a one-project block: the timer stays on top and the queue of the
 * tasks comes first. The goal is the
 * minutes, not finishing tasks. Ending writes a note on the project.
 */
export function FocusSession({ tasks, onComplete, onOpenTask, onNewTask }: {
  tasks: TaskWithRelations[]
  onComplete: (id: string) => void
  onOpenTask: (t: TaskWithRelations) => void
  onNewTask?: () => void
}) {
  const params = useSearchParams()
  const router = useRouter()
  const blockId = params.get("block")
  const [block, setBlock] = useState<FocusBlockView | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [notes, setNotes] = useState("")
  const [answers, setAnswers] = useState<string[]>(["", "", ""])
  const [fixing, setFixing] = useState(false)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!blockId) return
    let alive = true
    fetch(`/api/focus/${encodeURIComponent(blockId)}`).then((r) => (r.ok ? r.json() : null)).then((b: FocusBlockView | null) => {
      if (!alive || !b) return
      setBlock(b)
      setNotes(b.sessionNotes ?? "")
    }).catch(() => {})
    return () => { alive = false }
  }, [blockId])

  useEffect(() => {
    if (!block?.running) return
    const t = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(t)
  }, [block?.running])

  // FOC-02: a focus holds several projects — filter the queue by one of them.
  const [only, setOnly] = useState<string | null>(null)
  const top = (t: TaskWithRelations) => t.projects[0]?.project.parent?.name ?? t.projects[0]?.project.name ?? "No project"
  const projectNames = useMemo(() => [...new Set(tasks.filter((t) => t.status !== "DONE").map(top))].sort(), [tasks])
  // TSK-22: moves show at once; the server keeps the new hidden scores.
  const [ranks, setRanks] = useState<Record<string, number>>({})
  const queue = useMemo(() => focusQueue(only ? tasks.filter((t) => top(t) === only) : tasks, localDayString(), ranks), [tasks, only, ranks])
  const [dragId, setDragId] = useState<string | null>(null)
  const move = (from: number, to: number) => {
    const list = queue.upNext.map(queue.ranked)
    if (to < 0 || to >= list.length) return
    const next = ranksForMove(list, from, to)
    if (!Object.keys(next).length) return
    setRanks((r) => ({ ...r, ...next }))
    void fetch("/api/tasks/rank", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ranks: next }) })
      .then((r) => { if (!r.ok) throw new Error() })
      .catch(() => toast({ message: "Couldn't save the new order" }))
  }
  if (!blockId || !block) return null

  const act = async (body: Record<string, unknown>) => {
    try {
      const b = await blockAction(block.id, body)
      setBlock(b)
      setNow(Date.now())
      return b
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : "Couldn't update the block" })
      return null
    }
  }
  const review = block.kind === "REVIEW"
  const notesText = review
    ? REVIEW_QUESTIONS.map((q, i) => (answers[i].trim() ? `**${q}**\n${answers[i].trim()}` : "")).filter(Boolean).join("\n\n")
    : notes
  const saveNotes = (text: string) => {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => { void blockAction(block.id, { action: "notes", notes: text }).catch(() => {}) }, 800)
  }
  const seconds = liveSeconds(block, now)
  const target = block.targetMinutes
  const pct = target ? Math.min(100, Math.round((seconds / 60 / target) * 100)) : 100
  const done = block.status === "DONE"
  const reserved = block.mode === "RESERVED"

  const row = (t: TaskWithRelations, i?: number) => {
    const movable = typeof i === "number"
    const sub = t.projects[0]?.project.name
    const day = t.scheduledDate?.slice(0, 10)
    return (
      <li key={t.id} data-testid={movable ? "focus-up-next" : undefined}
        draggable={movable}
        onDragStart={movable ? (e) => { setDragId(t.id); e.dataTransfer.effectAllowed = "move" } : undefined}
        onDragEnd={movable ? () => setDragId(null) : undefined}
        onDragOver={movable && dragId ? (e) => e.preventDefault() : undefined}
        onDrop={movable && dragId ? (e) => {
          e.preventDefault()
          const from = queue.upNext.findIndex((x) => x.id === dragId)
          setDragId(null)
          if (from >= 0) move(from, i)
        } : undefined}
        className={`flex items-center gap-2 rounded-lg border bg-card px-2.5 py-2 text-[13.5px] ${dragId === t.id ? "opacity-40" : ""}`}>
        {movable && <GripVertical aria-hidden className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted-foreground/60" />}
        <button type="button" aria-label="Complete" onClick={() => onComplete(t.id)} className="h-[15px] w-[15px] shrink-0 rounded-[4px] border-[1.5px] border-[var(--card-check)]" />
        <button type="button" onClick={() => onOpenTask(t)} className="min-w-0 flex-1 truncate text-left hover:underline">{t.title}</button>
        {sub && <span className="hidden shrink-0 text-[11.5px] text-muted-foreground sm:inline">{sub}</span>}
        {t.routineId && <span className="shrink-0 text-[11.5px] text-muted-foreground" title="Routine">↻</span>}
        {day && <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">{day.slice(8, 10)}/{day.slice(5, 7)}{day.slice(0, 4) !== String(new Date().getFullYear()) ? `/${day.slice(2, 4)}` : ""}</span>}
        {movable && (
          <span className="flex shrink-0 items-center">
            <button type="button" aria-label="Move up" data-testid="rank-up" disabled={i === 0} onClick={() => move(i, i - 1)} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"><ChevronUp className="h-3.5 w-3.5" /></button>
            <button type="button" aria-label="Move down" data-testid="rank-down" disabled={i === queue.upNext.length - 1} onClick={() => move(i, i + 1)} className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30"><ChevronDown className="h-3.5 w-3.5" /></button>
          </span>
        )}
      </li>
    )
  }

  return (
    <section data-testid="focus-session" className="space-y-3">
      <div className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center gap-3 rounded-xl border border-[var(--brand)]/25 bg-[var(--brand-tint)] px-3 py-2.5 backdrop-blur">
        <span className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--brand)]">{review ? "Review" : "Focus block"}</span>
        <span className="text-[24px] font-semibold tabular-nums text-[var(--brand)]">{fmtClock(seconds)}</span>
        <span className="text-[12.5px] text-muted-foreground">of {target} min{block.extraMinutes > 0 && !done ? ` (+${block.extraMinutes} to make up)` : block.extraMinutes < 0 && !done ? ` (${-block.extraMinutes} ahead)` : ""}</span>
        {!fixing && <button type="button" data-testid="focus-edit-time" aria-label="Edit time" title="Correct the time worked" onClick={() => setFixing(true)} className="rounded p-1 text-muted-foreground hover:bg-card hover:text-foreground"><Pencil className="h-3.5 w-3.5" /></button>}
        {fixing && <WorkedEditor minutes={Math.round(seconds / 60)} onClose={() => setFixing(false)} onSave={async (m) => { const b = await blockAction(block.id, { action: "set_worked", minutes: m }); setBlock(b); setNow(Date.now()) }} />}
        <div className="h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-[var(--card-bg)]"><div className="h-full bg-[var(--brand)]" style={{ width: `${pct}%` }} /></div>
        {!done && (block.running
          ? <button type="button" data-testid="focus-pause" onClick={() => act({ action: "pause" })} className="inline-flex items-center gap-1 rounded-md border bg-card px-2.5 py-1 text-[12.5px]"><Pause className="h-3 w-3" /> Pause</button>
          : <button type="button" data-testid="focus-start" onClick={() => act({ action: "start" })} className="inline-flex items-center gap-1 rounded-md border bg-card px-2.5 py-1 text-[12.5px]"><Play className="h-3 w-3" /> {seconds ? "Resume" : "Start"}</button>)}
        {!done && (
          <button type="button" data-testid="focus-end" onClick={async () => {
            if (saveTimer.current) clearTimeout(saveTimer.current)
            await blockAction(block.id, { action: "notes", notes: notesText }).catch(() => {})
            const b = await act({ action: "end" })
            if (b) {
              toast({ message: `Block ended: ${Math.round(liveSeconds(b) / 60)} min${b.noteId ? ", saved as a note" : ""}` })
              router.replace(window.location.pathname)
            }
          }} className="inline-flex items-center gap-1 rounded-md bg-[var(--brand)] px-2.5 py-1 text-[12.5px] font-medium text-white"><Square className="h-3 w-3" /> {reserved ? "Done for today" : "End block"}</button>
        )}
        {done && <span className="text-[12.5px] text-muted-foreground">{reserved ? "✓ Done for today" : "Ended"}</span>}
        {asksStillWorking(block, now) && <div className="basis-full"><StillWorking block={block} onChanged={(b) => { setBlock(b); setNow(Date.now()) }} /></div>}
      </div>

      {review && (
        <div className="space-y-2 rounded-xl border bg-card p-3">
          {REVIEW_QUESTIONS.map((q, i) => (
            <label key={q} className="block text-[13px] font-medium">{q}
              <textarea id={`review-${i}`} rows={2} value={answers[i]} disabled={done}
                onChange={(e) => { const a = [...answers]; a[i] = e.target.value; setAnswers(a); saveNotes(REVIEW_QUESTIONS.map((qq, k) => (a[k].trim() ? `**${qq}**\n${a[k].trim()}` : "")).filter(Boolean).join("\n\n")) }}
                className="mt-1 w-full resize-y rounded-md border bg-background px-2 py-1.5 text-[13.5px] font-normal" />
            </label>
          ))}
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_240px]">
        <div className="space-y-2">
          {onNewTask && <button type="button" onClick={onNewTask} className="w-full rounded-lg border border-dashed px-3 py-2 text-left text-[13px] text-muted-foreground hover:text-foreground">＋ Add a task…</button>}
          {projectNames.length > 1 && (
            <div className="flex flex-wrap gap-1.5" data-testid="focus-filter">
              {[null, ...projectNames].map((n) => (
                <button key={n ?? "all"} type="button" onClick={() => setOnly(n)}
                  className={`rounded-full border px-2 py-[1px] text-[12px] ${only === n ? "border-[var(--brand)] bg-[var(--brand-tint)] font-medium text-[var(--brand)]" : "text-muted-foreground"}`}>
                  {n ?? "All projects"}
                </button>
              ))}
            </div>
          )}
          {queue.tracks.length > 0 && <h4 data-testid="focus-from-tracks" className="pt-1 text-[12px] font-semibold text-[var(--brand)]">From your tracks · {queue.tracks.length}</h4>}
          <ol className="space-y-1.5">{queue.tracks.map((t) => row(t))}</ol>
          {queue.overdue.length > 0 && <h4 className="pt-1 text-[12px] font-semibold text-[var(--danger,#c2410c)]">Overdue · {queue.overdue.length}</h4>}
          <ol className="space-y-1.5">{queue.overdue.map((t) => row(t))}</ol>
          {queue.today.length > 0 && <h4 className="pt-1 text-[12px] font-semibold text-muted-foreground">Today · {queue.today.length}</h4>}
          <ol className="space-y-1.5">{queue.today.map((t) => row(t))}</ol>
          {queue.hiddenRoutine > 0 && <p className="text-[11.5px] text-muted-foreground">↻ {queue.hiddenRoutine} later routine {queue.hiddenRoutine === 1 ? "occurrence" : "occurrences"} hidden: they show up on their day.</p>}
          <h4 className="pt-1 text-[12px] font-semibold text-muted-foreground">Up next · {queue.upNext.length}</h4>
          <ol className="space-y-1.5">{queue.upNext.map((t, i) => row(t, i))}</ol>
        </div>
        {!review && (
          <div className="space-y-1">
            <label htmlFor="focus-notes" className="text-[12px] font-semibold text-muted-foreground">Session notes</label>
            <textarea id="focus-notes" rows={8} value={notes} disabled={done}
              onChange={(e) => { setNotes(e.target.value); saveNotes(e.target.value) }}
              placeholder="Write as you go. When the block ends, this becomes a note of the project."
              className="w-full resize-y rounded-lg border bg-card px-2.5 py-2 text-[13px]" />
          </div>
        )}
      </div>
    </section>
  )
}
