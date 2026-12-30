"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Plus } from "lucide-react"
import { GoalEditor } from "./focus-editor"
import { FOCUS_CHANGED, fmtMinutes, loadFocusOverview, unitLabel, unitPer, type FocusOverview } from "./focus-api"

/**
 * FOC-04, the Goals menu: how much time each project gets (per day … year),
 * what was done in the period, and whether this week's Focus plan keeps the
 * goal's pace; then the projects with no goal. Edit here or on the project
 * page (same editor, two-screens rule). The days are planned in Focus.
 */
export function GoalsList() {
  const [data, setData] = useState<FocusOverview | null>(null)
  const [editing, setEditing] = useState<string | null | "new">(null)
  const load = useCallback(() => { void loadFocusOverview().then(setData) }, [])
  useEffect(() => {
    load()
    window.addEventListener(FOCUS_CHANGED, load)
    return () => window.removeEventListener(FOCUS_CHANGED, load)
  }, [load])

  return (
    <div className="mx-auto grid w-full max-w-[920px] gap-5 px-4 py-6" data-testid="goals-list">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-[19px] font-semibold tracking-[-0.01em] text-[var(--ink)]">Goals</h1>
          <p className="text-[13px] text-muted-foreground">How much time each project gets. A goal on a project covers its sub-projects. The days are planned each week in <Link href="/focus" className="text-[var(--brand)] hover:underline">Focus</Link>.</p>
        </div>
        <button type="button" data-testid="goal-new" onClick={() => setEditing("new")} className="inline-flex items-center gap-1 rounded-md bg-[var(--brand)] px-3 py-1.5 text-[13px] font-medium text-white"><Plus className="h-3.5 w-3.5" /> Set a goal</button>
      </header>

      {data === null && <p className="text-[13px] text-muted-foreground">Loading…</p>}
      {data && data.focus.length === 0 && (
        <div className="rounded-[14px] border border-dashed px-4 py-5 text-[13px] text-muted-foreground">
          No goal yet. Set one, for example &ldquo;Learning, 2 h per month&rdquo;. Or ask Claude to propose them from your projects.
        </div>
      )}
      {data && data.focus.length > 0 && (
        <div className="overflow-hidden rounded-[14px] border bg-card">
          {data.focus.map((f) => {
            const pct = Math.min(100, Math.round((f.worked / f.minutes) * 100))
            return (
              <div key={f.project.id} data-testid="goal-row" className="grid gap-1.5 border-b px-4 py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_230px] sm:items-center sm:gap-4">
                <div className="grid gap-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <Link href={`/projects/${f.project.id}`} className="text-[14.5px] font-semibold hover:underline">{f.project.name}</Link>
                    <span className="text-[12.5px] text-muted-foreground">{fmtMinutes(f.minutes)} per {unitLabel(f.unit)}{f.reviewEvery ? ` · review every ${unitLabel(f.reviewEvery)}` : ""}</span>
                  </span>
                  {f.week.short && (
                    <Link href="/focus" className="w-fit text-[12px] text-[var(--warning)] hover:underline">
                      {f.week.planned ? `This week's plan gives ${fmtMinutes(f.week.planned)}` : "Not in this week's plan"}
                    </Link>
                  )}
                </div>
                <div className="grid gap-1">
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--chip-bg)]"><div className="h-full bg-[var(--brand)]" style={{ width: `${pct}%` }} /></div>
                  <span className="flex justify-between gap-2 text-[12px] text-muted-foreground">
                    <span>{fmtMinutes(f.worked)} of {fmtMinutes(f.minutes)} {unitPer(f.unit)}</span>
                    <button type="button" onClick={() => setEditing(f.project.id)} className="text-[var(--brand)] hover:underline">Edit</button>
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {data && data.outOfFocus.length > 0 && (
        <section data-testid="out-of-focus" className="grid gap-2 rounded-[14px] border border-[var(--followup-border)] bg-[var(--followup-bg)] px-3.5 py-3">
          <h2 className="text-[13.5px] font-semibold text-[var(--followup-ink)]">No goal · {data.outOfFocus.length} projects with open tasks</h2>
          <p className="text-[12.5px] text-muted-foreground">No goal here or on their parent: the ones most likely to stall. Pick one to set its goal.</p>
          <div className="flex flex-wrap gap-1.5">
            {data.outOfFocus.map((p) => (
              <button key={p.id} type="button" title={`${p.openTasks} open · postponed ${p.postponed}× · last activity ${p.lastActivity ?? "—"}`}
                onClick={() => setEditing(p.id)}
                className="rounded-md border bg-card px-2 py-0.5 text-[12.5px] hover:border-[var(--brand)]">
                {p.name} · {p.openTasks}{p.postponed ? ` · →${p.postponed}×` : ""}
              </button>
            ))}
          </div>
        </section>
      )}

      {editing && <GoalEditor projectId={editing === "new" ? null : editing} onClose={() => { setEditing(null); load() }} />}
    </div>
  )
}
