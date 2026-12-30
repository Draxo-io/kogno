"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CheckCircle2, ChevronDown, ChevronRight, Circle, FileText, FolderOpen, Hourglass, PenLine, Loader2 } from "lucide-react"
import { Counters } from "@/components/tasks/task-bits"
import { ROLE_LABELS } from "@/components/projects/project-people-section"
import { dayOf, lateDays, localDayString } from "@/lib/follow-ups"
import { cn, projectPath } from "@/lib/utils"
import type { PersonWithRelations } from "@/types/person"
import type { ProjectRole } from "@/types/project"
import type { TaskWithRelations } from "@/types/task"

export type OverviewTask = TaskWithRelations & { snoozedCount?: number }

export interface PersonOverviewData {
  iOwe: OverviewTask[]
  waitingOn: OverviewTask[]
  done: OverviewTask[]
  meetings: {
    total: number
    since: string | null
    last: string | null
    next: { id: string; title: string; date: string | null; time: string | null; isDraft: boolean } | null
    recent: { id: string; title: string; date: string | null; time: string | null; createdVia?: string; summary: string | null }[]
  }
  openAgendas: { id: string; title: string; date: string | null }[]
  projects: { id: string; name: string; slug: string; role: ProjectRole | null; parent: { id: string; name: string } | null }[]
}

/** "9 Sep", or "9 Sep 2024" outside the current year (all-day dates are midnight UTC). */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function fmtDay(iso: string | null | undefined, today: string = localDayString()): string {
  const day = dayOf(iso)
  if (!day) return "—"
  const [y, mo, d] = day.split("-").map(Number)
  return `${d} ${MONTHS[mo - 1]}${day.slice(0, 4) === today.slice(0, 4) ? "" : ` ${y}`}`
}

/** "Last meeting: 9 Sep · Next: — · 17 meetings since 2025". */
export function meetingLine(m: PersonOverviewData["meetings"], today: string = localDayString()): string {
  const parts = [
    `Last meeting: ${m.last ? fmtDay(m.last, today) : "—"}`,
    `Next: ${m.next?.date ? fmtDay(m.next.date, today) : "—"}`,
  ]
  if (m.total > 0) parts.push(`${m.total} ${m.total === 1 ? "meeting" : "meetings"}${m.since ? ` since ${dayOf(m.since)!.slice(0, 4)}` : ""}`)
  return parts.join(" · ")
}

/**
 * PPL-02: Context (the old "Notes / Bio", always visible, edited in place).
 * Saves on blur; a save already running is not sent twice.
 */
export function ContextBox({ person, onSave }: { person: Pick<PersonWithRelations, "id" | "bio" | "name">; onSave: (bio: string | null) => Promise<void> }) {
  const [value, setValue] = useState(person.bio ?? "")
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const savingRef = useRef(false)
  const ref = useRef<HTMLTextAreaElement>(null)

  // A new person (or a sync that changed the bio) replaces the draft.
  useEffect(() => { setValue(person.bio ?? "") }, [person.id, person.bio])

  // Grow with the text.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.max(56, el.scrollHeight)}px`
  }, [value])

  const save = async () => {
    const next = value.trim()
    if (next === (person.bio ?? "").trim() || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await onSave(next || null)
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <section data-testid="person-context" className="rounded-xl border border-amber-200/70 bg-amber-50/60 p-3 dark:border-amber-900/50 dark:bg-amber-950/20">
      <label htmlFor={`context-${person.id}`} className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800/80 dark:text-amber-300/80">
        <PenLine className="h-3 w-3" /> Context
        {saving && <Loader2 className="h-3 w-3 animate-spin" />}
        {saved && <span className="font-normal normal-case tracking-normal">Saved</span>}
      </label>
      <textarea
        id={`context-${person.id}`}
        ref={ref}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        placeholder={`Who is ${person.name.split(/\s+/)[0]}? How you know them, what they prefer, what to remember before talking to them…`}
        rows={2}
        className="w-full resize-none bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60"
      />
    </section>
  )
}

function TaskLine({ task, onOpen, onToggle, waiting }: { task: OverviewTask; onOpen: () => void; onToggle: () => void; waiting?: boolean }) {
  const today = localDayString()
  const late = waiting ? lateDays(task, today) : 0
  const project = task.projects[0]?.project
  const when = task.dueDate ?? task.scheduledDate
  return (
    <li data-testid={waiting ? "waiting-task" : "owe-task"} className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-accent/50" onClick={onOpen}>
      <button
        type="button"
        aria-label={waiting ? "Mark as delivered" : "Mark as done"}
        className="mt-0.5 shrink-0"
        onClick={(e) => { e.stopPropagation(); onToggle() }}
      >
        {waiting
          ? <Hourglass className="h-3.5 w-3.5 text-[var(--ink-faint)] hover:text-primary" />
          : <Circle className="h-3.5 w-3.5 text-muted-foreground/50 hover:text-primary" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className={cn("truncate", waiting && "text-[var(--followup-ink,inherit)]")}>{task.title}</div>
        <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          {project && <span className="truncate">{projectPath(project)}</span>}
          {project && (when || late > 0 || (task.snoozedCount ?? 0) > 0) && <span>·</span>}
          {late > 0 ? (
            <span className="text-[var(--danger)]">{late}d late</span>
          ) : when ? (
            <span>{fmtDay(when, today)}</span>
          ) : waiting ? (
            <span>no date</span>
          ) : null}
          {(task.snoozedCount ?? 0) > 0 && <span>· ↻ snoozed {task.snoozedCount}×</span>}
          {!waiting && <Counters worked={task.workedCount} postponed={task.postponedCount} inline compact />}
        </div>
      </div>
    </li>
  )
}

function Block({ title, count, testId, children, empty }: { title: string; count: number; testId: string; children: React.ReactNode; empty: string }) {
  return (
    <section data-testid={testId} className="rounded-xl border bg-card p-3">
      <h3 className="mb-1.5 flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
        {count > 0 && <span className="rounded-full bg-[var(--chip-bg)] px-1.5 text-[10.5px] font-medium normal-case tracking-normal">{count}</span>}
      </h3>
      {count === 0 ? <p className="px-1 py-1 text-xs text-muted-foreground">{empty}</p> : children}
    </section>
  )
}

/** PPL-02 body: I owe → Waiting on → ✓ done (collapsed) → Latest meetings → Projects in common. */
export function PersonOverviewSections({
  person, data, onOpenTask, onToggleTask, allNotes,
}: {
  person: Pick<PersonWithRelations, "id" | "name">
  data: PersonOverviewData
  onOpenTask: (t: OverviewTask) => void
  onToggleTask: (t: OverviewTask) => void
  allNotes: PersonWithRelations["notes"]
}) {
  const [showDone, setShowDone] = useState(false)
  const [showAllMeetings, setShowAllMeetings] = useState(false)
  const first = person.name.split(/\s+/)[0]
  const meetings = allNotes.filter((nn) => !nn.note.isDraft && !nn.note.needsReview)

  return (
    <div className="grid gap-4 md:grid-cols-2 md:items-start">
      <div className="space-y-4">
        <Block title={`I owe ${first}`} count={data.iOwe.length} testId="person-i-owe" empty={`Nothing you owe ${first}.`}>
          <ul>{data.iOwe.map((t) => <TaskLine key={t.id} task={t} onOpen={() => onOpenTask(t)} onToggle={() => onToggleTask(t)} />)}</ul>
        </Block>
        <Block title={`Waiting on ${first}`} count={data.waitingOn.length} testId="person-waiting-on" empty={`${first} owes you nothing right now.`}>
          <ul>{data.waitingOn.map((t) => <TaskLine key={t.id} task={t} waiting onOpen={() => onOpenTask(t)} onToggle={() => onToggleTask(t)} />)}</ul>
        </Block>
        {data.done.length > 0 && (
          <div>
            <button type="button" data-testid="person-done-toggle" onClick={() => setShowDone((v) => !v)}
              className="flex items-center gap-1 px-1 text-xs text-muted-foreground hover:text-foreground">
              {showDone ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              {data.done.length} done · {showDone ? "hide" : "show"}
            </button>
            {showDone && (
              <ul className="mt-1 rounded-xl border bg-card p-2" data-testid="person-done-list">
                {data.done.map((t) => (
                  <li key={t.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1 text-sm text-muted-foreground hover:bg-accent/50" onClick={() => onOpenTask(t)}>
                    <button type="button" aria-label="Mark as not done" onClick={(e) => { e.stopPropagation(); onToggleTask(t) }}>
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                    </button>
                    <span className="flex-1 truncate line-through">{t.title}</span>
                    {t.assigneePersonId && <span className="shrink-0 text-[10.5px] uppercase tracking-wide">delivered</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="space-y-4">
        <Block title="Latest meetings" count={data.meetings.total} testId="person-meetings" empty={`No meetings with ${first} yet.`}>
          <ul className="space-y-0.5">
            {(showAllMeetings ? meetings.map((nn) => ({ id: nn.noteId, title: nn.note.title, date: nn.note.date, summary: null as string | null })) : data.meetings.recent).map((n) => (
              <li key={n.id}>
                <Link href={`/notes/${n.id}`} className="block rounded-md px-2 py-1.5 hover:bg-accent/50">
                  <div className="flex items-baseline gap-2 text-sm">
                    <span className="w-14 shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDay(n.date)}</span>
                    <span className="min-w-0 truncate">{n.title}</span>
                  </div>
                  {n.summary && <p className="ml-16 line-clamp-2 text-xs text-muted-foreground">{n.summary}</p>}
                </Link>
              </li>
            ))}
          </ul>
          {data.meetings.total > data.meetings.recent.length && (
            <button type="button" onClick={() => setShowAllMeetings((v) => !v)} className="mt-1 px-2 text-xs text-primary hover:underline">
              {showAllMeetings ? "Show the latest" : `See all ${data.meetings.total} →`}
            </button>
          )}
        </Block>

        <Block title="Projects in common" count={data.projects.length} testId="person-projects" empty={`${first} isn't in any project yet.`}>
          <div className="flex flex-wrap gap-1.5 px-1 pb-1">
            {data.projects.map((p) => (
              <Link key={p.id} href={`/projects/${p.id}`}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-[var(--chip-bg)] px-2 py-0.5 text-xs text-[var(--ink-soft)] hover:bg-[var(--shell-pressed)]">
                <FolderOpen className="h-3 w-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{projectPath(p)}</span>
                {p.role && <span className="shrink-0 text-muted-foreground">· {ROLE_LABELS[p.role]}</span>}
              </Link>
            ))}
          </div>
        </Block>

        {data.openAgendas.length > 0 && (
          <section className="rounded-xl border border-dashed p-3">
            <h3 className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Open agendas</h3>
            <ul>
              {data.openAgendas.map((a) => (
                <li key={a.id}>
                  <Link href={`/notes/${a.id}`} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent/50">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span className="min-w-0 flex-1 truncate">{a.title}</span>
                    {a.date && <span className="shrink-0 text-xs text-muted-foreground">{fmtDay(a.date)}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

