"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ChevronLeft, ChevronRight, Copy, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "@/components/toaster"
import { useProjects } from "@/hooks/use-tasks"
import { addDaysTo } from "@/lib/follow-ups"
import { ProjectSelect } from "./project-select"
import { copyPreviousWeek, FOCUS_CHANGED, fmtMinutes, loadWeekPlan, modeLabel, QUOTA_CHOICES, setQuota, setWorked, unitLabel, type WeekPlan } from "./focus-api"
import { WorkedEditor } from "./worked-editor"

const dayHead = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" })
/** Saturday and Sunday: no quotas are planned there, so the columns are shaded as margin. */
const isWeekend = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay() % 6 === 0
const WEEKEND = "bg-muted/60"
const weekTitle = (days: string[]) => {
  const f = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" })
  return `${f(days[0], { day: "numeric", month: "short" })} – ${f(days[6], { day: "numeric", month: "short" })}`
}

/**
 * FOC-04, the Focus menu: the week's plan. One row per goal (and per project
 * with quotas), one column per day; each cell is that day's quota, with no
 * start time. Made fresh each week; "Copy last week" fills the empty days.
 * The Week column compares the plan with the goal's pace. Today shows the
 * day's quotas (focus-today.tsx) — keep both in step.
 */
export function WeekPlanView() {
  const projects = useProjects()
  const [week, setWeek] = useState<string | undefined>(undefined)
  const [plan, setPlan] = useState<WeekPlan | null>(null)
  const [extra, setExtra] = useState<string[]>([])
  const [adding, setAdding] = useState("")
  /** FOC-05: the cell whose time worked is being corrected ("projectId|day"). */
  const [fixing, setFixing] = useState<string | null>(null)
  const load = useCallback(() => { void loadWeekPlan(week).then(setPlan) }, [week])
  useEffect(() => {
    load()
    window.addEventListener(FOCUS_CHANGED, load)
    return () => window.removeEventListener(FOCUS_CHANGED, load)
  }, [load])

  if (!plan) return <div className="mx-auto w-full max-w-[1040px] px-4 py-6 text-[13px] text-muted-foreground">Loading…</div>

  const ids = new Set(plan.rows.map((r) => r.project.id))
  const rows: WeekPlan["rows"] = [
    ...plan.rows,
    ...extra.filter((id) => !ids.has(id)).map((id) => ({ project: { id, name: projects.find((p) => p.id === id)?.name ?? "Project" }, goal: null, asked: null, quotas: {}, planned: 0, bank: null })),
  ]
  const empty = plan.rows.every((r) => r.planned === 0)
  const dayTotal = (d: string) => rows.reduce((n, r) => n + (r.quotas[d]?.minutes ?? 0), 0)
  const total = rows.reduce((n, r) => n + r.planned, 0)

  const change = async (projectId: string, day: string, minutes: number) => {
    try { await setQuota(projectId, day, minutes) } catch (e) { toast({ message: e instanceof Error ? e.message : "Couldn't save the quota" }) }
  }
  const copy = async () => {
    try {
      const { copied } = await copyPreviousWeek(plan.week)
      toast({ message: copied ? `Copied ${copied} quota${copied === 1 ? "" : "s"} from last week` : "Nothing to copy: those days are planned" })
    } catch (e) { toast({ message: e instanceof Error ? e.message : "Couldn't copy last week" }) }
  }

  return (
    <div className="mx-auto grid w-full max-w-[1040px] gap-4 px-4 py-6" data-testid="week-plan">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Focus · {weekTitle(plan.days)}</h1>
          <p className="text-[13px] text-muted-foreground">How much to do each day, with no set time: do it whenever you can. Plan each week; the goals are in <Link href="/goals" className="text-[var(--brand)] hover:underline">Goals</Link>.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="Previous week" onClick={() => setWeek(addDaysTo(plan.week, -7))} className="rounded-md border p-1.5 hover:bg-accent"><ChevronLeft className="h-4 w-4" /></button>
          {week && <button type="button" onClick={() => setWeek(undefined)} className="rounded-md border px-2.5 py-1 text-[12.5px] hover:bg-accent">This week</button>}
          <button type="button" aria-label="Next week" onClick={() => setWeek(addDaysTo(plan.week, 7))} className="rounded-md border p-1.5 hover:bg-accent"><ChevronRight className="h-4 w-4" /></button>
          {plan.previousWeekPlanned && (
            <button type="button" data-testid="copy-week" onClick={copy} className={cn("inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12.5px] font-medium", empty ? "bg-[var(--brand)] text-white" : "border hover:bg-accent")}>
              <Copy className="h-3.5 w-3.5" /> Copy last week
            </button>
          )}
        </div>
      </header>

      {empty && <p className="rounded-[12px] border border-dashed px-4 py-3 text-[13px] text-muted-foreground">This week has no plan yet. Pick each goal&apos;s minutes per day below{plan.previousWeekPlanned ? ", or start from last week" : ""}.</p>}

      <div className="overflow-x-auto rounded-[14px] border bg-card">
        <table className="w-full min-w-[780px] border-collapse text-[13px] tabular-nums">
          <thead>
            <tr className="border-b text-[12px] text-muted-foreground">
              <th className="px-3 py-2 text-left font-semibold">Goal</th>
              {plan.days.map((d) => <th key={d} data-weekend={isWeekend(d) || undefined} className={cn("px-1 py-2 font-semibold", isWeekend(d) && WEEKEND, d === plan.today && "text-[var(--brand)]")}>{dayHead(d)}</th>)}
              <th className="px-3 py-2 text-right font-semibold">Week</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const short = r.asked !== null && r.planned + 1 < r.asked
              return (
                <tr key={r.project.id} className="border-b last:border-b-0" data-testid="plan-row">
                  <td className="px-3 py-2 text-left">
                    <Link href={`/projects/${r.project.id}`} className="font-medium hover:underline">{r.project.name}</Link>
                    <span className="block text-[11.5px] text-muted-foreground">{r.goal ? `${fmtMinutes(r.goal.minutes)} / ${unitLabel(r.goal.unit)} · ${modeLabel(r.goal.mode)}` : "no goal"}</span>
                    {r.bank && r.bank.balance !== 0 && (
                      <span data-testid="plan-bank" className={cn("block text-[11.5px]", r.bank.balance > 0 ? "text-[var(--warning)]" : "text-[var(--worked)]")}>
                        {r.bank.balance > 0 ? `${fmtMinutes(r.bank.balance)} to make up` : `${fmtMinutes(-r.bank.balance)} ahead`}{r.bank.until > plan.days[6] ? ` by ${new Date(`${r.bank.until}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : " this week"}
                      </span>
                    )}
                  </td>
                  {plan.days.map((d) => {
                    const q = r.quotas[d]
                    const value = q?.minutes ?? 0
                    const choices = QUOTA_CHOICES.includes(value) ? QUOTA_CHOICES : [...QUOTA_CHOICES, value].sort((a, b) => a - b)
                    return (
                      <td key={d} className={cn("group/cell relative px-1 py-1.5 text-center", isWeekend(d) && WEEKEND, d === plan.today && "bg-[var(--brand-tint)]/50")}>
                        <select id={`quota-${r.project.id}-${d}`} aria-label={`${r.project.name} on ${dayHead(d)}`} value={value}
                          onChange={(e) => void change(r.project.id, d, Number(e.target.value))}
                          className={cn("h-8 w-[74px] rounded-md border bg-background px-1 text-center text-[12.5px]", !value && "border-dashed text-muted-foreground")}>
                          {choices.map((m) => <option key={m} value={m}>{m ? fmtMinutes(m) : "—"}</option>)}
                        </select>
                        <CellStatus q={q} day={d} today={plan.today} reserved={r.goal?.mode === "RESERVED"}
                          editing={fixing === `${r.project.id}|${d}`} onEdit={() => setFixing(`${r.project.id}|${d}`)} onClose={() => setFixing(null)}
                          onSave={(m) => setWorked(r.project.id, d, m)} />
                      </td>
                    )
                  })}
                  <td className={cn("px-3 py-2 text-right text-[12.5px]", short ? "text-[var(--warning)]" : r.asked !== null ? "text-[var(--worked)]" : "text-muted-foreground")}>
                    {r.planned ? fmtMinutes(r.planned) : "—"}
                    {r.asked !== null && <span className="block text-[11px]">{short ? `${fmtMinutes(r.asked - r.planned)} short` : "on pace ✓"}</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className="border-t text-[12.5px] font-semibold">
              <td className="px-3 py-2 text-left">Day total</td>
              {plan.days.map((d) => <td key={d} className={cn("px-1 py-2 text-center", isWeekend(d) && WEEKEND)}>{dayTotal(d) ? fmtMinutes(dayTotal(d)) : "—"}</td>)}
              <td className="px-3 py-2 text-right">{total ? fmtMinutes(total) : "—"}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-muted-foreground">Add a project without a goal:</span>
        <ProjectSelect id="plan-add-project" projects={projects} value={adding} onChange={setAdding} className="w-[280px]" />
        <button type="button" disabled={!adding} onClick={() => { setExtra((x) => [...x, adding]); setAdding("") }}
          className="inline-flex h-9 items-center gap-1 rounded-md border px-3 disabled:opacity-50"><Plus className="h-3.5 w-3.5" /> Add row</button>
      </div>
      <p className="text-[12px] text-muted-foreground">A goal per month or year shows the minutes a week that keep its pace. With <b>Hours to meet</b>, what a day misses is added to the days left in the period (+ under the quota), and extra time takes it off. With <b>Reserved time</b>, a missed day leaves no debt. Click the time done on any day up to today to correct it.</p>
    </div>
  )
}

type Quota = WeekPlan["rows"][number]["quotas"][string]

/**
 * FOC-05, under a day's quota: its share of the hours bank (+ to make up, −
 * ahead), the time done (click to correct it), "✓ done" (Reserved time,
 * "Done for today") or "skipped" (a past day of Reserved time with nothing).
 */
function CellStatus({ q, day, today, reserved, editing, onEdit, onClose, onSave }: {
  q: Quota | undefined; day: string; today: string; reserved: boolean
  editing: boolean; onEdit: () => void; onClose: () => void; onSave: (minutes: number) => Promise<unknown>
}) {
  if (editing) {
    return (
      <div className="absolute left-1/2 top-full z-20 mt-1 -translate-x-1/2 rounded-lg border bg-card p-2 shadow-lg">
        <span className="mb-1 block text-left text-[11.5px] font-medium">Time worked on {new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", timeZone: "UTC" })}</span>
        <WorkedEditor minutes={q?.worked ?? 0} onSave={onSave} onClose={onClose} />
      </div>
    )
  }
  const past = day < today
  const canLog = day <= today
  const extra = !past && q?.extra ? <span data-testid="cell-extra" className={cn("block text-[10.5px]", q.extra > 0 ? "text-[var(--warning)]" : "text-[var(--worked)]")}>{q.extra > 0 ? `+${q.extra} to make up` : `${q.extra} ahead`}</span> : null
  const worked = q?.worked ?? 0
  let label: string | null = null
  let tone = "text-muted-foreground"
  if (reserved && q?.done) { label = worked ? `✓ done · ${fmtMinutes(worked)}` : "✓ done"; tone = "text-[var(--worked)]" }
  else if (worked > 0) { label = `${fmtMinutes(worked)} done`; if (q && worked >= q.minutes + Math.max(0, q.extra)) tone = "text-[var(--worked)]" }
  else if (reserved && past && q?.minutes) { label = "skipped" }
  return (
    <>
      {extra}
      {label && canLog
        ? <button type="button" data-testid="cell-worked" onClick={onEdit} title="Correct the time worked" className={cn("block w-full text-[10.5px] hover:underline", tone)}>{label}</button>
        : label ? <span className={cn("block text-[10.5px]", tone)}>{label}</span> : null}
      {!label && canLog && (
        <button type="button" data-testid="cell-log" onClick={onEdit}
          className={cn("block w-full text-[10.5px] text-muted-foreground hover:text-[var(--brand)] hover:underline", !q && "opacity-0 focus:opacity-100 group-hover/cell:opacity-100")}>log time</button>
      )}
    </>
  )
}
