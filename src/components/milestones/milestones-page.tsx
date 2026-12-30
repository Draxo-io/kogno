"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Archive, ExternalLink, Lock, Milestone as MilestoneIcon, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { McpBadge } from "@/components/ui/mcp-badge"
import { toast } from "@/components/toaster"
import { cn } from "@/lib/utils"
import { CATEGORY_LABEL, KIND_LABEL, MILESTONE_CATEGORIES, formatMilestoneDate, type MilestoneCategory } from "@/lib/milestones"
import { MilestoneQuickAdd } from "./milestone-quick-add"
import { MilestoneLanes } from "./milestone-lanes"
import { MilestoneSeptenniums } from "./milestone-septenniums"
import { MilestoneEditDialog } from "./milestone-edit-dialog"
import { CATEGORY_COLOR, EVIDENCE_LABEL, evidenceHref, localToday, type MilestoneItem, type MilestonesData } from "./milestone-types"

type View = "lanes" | "septenniums"
const VIEW_KEY = "kogno:milestones-view"

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "septenniums" ? "septenniums" : "lanes"
  } catch {
    return "lanes"
  }
}

const NON_HEALTH = MILESTONE_CATEGORIES.filter((c) => c !== "HEALTH")

/**
 * Milestones (TML-01): quick add on top, what is ongoing (medicines and other
 * lines, with their doses), and two views — Lanes and Septenniums. Selecting
 * a bar or a dot opens its card below, where a dose change or the end is one
 * more line of text.
 */
export function MilestonesPage() {
  const [data, setData] = useState<MilestonesData | null>(null)
  const [error, setError] = useState(false)
  const [view, setView] = useState<View>("lanes")
  const [selected, setSelected] = useState<{ type: "milestone" | "line"; id: string } | null>(null)
  const [editing, setEditing] = useState<MilestoneItem | null>(null)
  const today = localToday()
  const categories = data?.healthEnabled === false ? NON_HEALTH : MILESTONE_CATEGORIES

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/milestones")
      if (!res.ok) throw new Error(String(res.status))
      setData(await res.json())
      setError(false)
    } catch {
      setError(true)
    }
  }, [])

  useEffect(() => {
    setView(readView())
    void load()
  }, [load])

  const chooseView = (v: View) => {
    setView(v)
    try { localStorage.setItem(VIEW_KEY, v) } catch { /* per-viewer convenience only */ }
  }

  const saved = (msg: string) => {
    toast({ message: msg })
    void load()
  }

  const archive = async (m: MilestoneItem) => {
    const res = await fetch(`/api/milestones/${m.id}`, { method: "DELETE" })
    if (res.ok) {
      setSelected(null)
      saved(`Archived: ${m.title}.`)
    } else toast({ message: "Couldn't archive the milestone." })
  }

  const ongoing = useMemo(() => (data?.lines ?? []).filter((l) => l.open), [data])
  const selectedLine = selected?.type === "line" ? data?.lines.find((l) => l.id === selected.id) ?? null : null
  const selectedMilestone = selected?.type === "milestone" ? data?.milestones.find((m) => m.id === selected.id) ?? null : null
  const lineMilestones = selectedLine ? (data?.milestones ?? []).filter((m) => m.lineId === selectedLine.id) : []

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-4 py-5 md:px-6">
      <header className="flex items-center gap-2">
        <MilestoneIcon className="h-5 w-5 text-[var(--ink-muted)]" />
        <h1 className="text-lg font-semibold text-[var(--ink)]">Milestones</h1>
      </header>

      <MilestoneQuickAdd onSaved={saved} categories={categories} />

      {error && <p role="alert" className="text-sm text-[var(--danger)]">Couldn&apos;t load your milestones. <button className="underline" onClick={() => void load()}>Try again</button></p>}

      {ongoing.length > 0 && (
        <section aria-label="Ongoing" className="rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-3 shadow-[var(--card-shadow)]">
          <h2 className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">Ongoing</h2>
          <ul className="divide-y divide-[var(--shell-line)]">
            {ongoing.map((l) => (
              <li key={l.id}>
                <button type="button" onClick={() => setSelected({ type: "line", id: l.id })} className="flex w-full items-start gap-2 py-2 text-left">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[l.category] }} />
                  <span className="min-w-0 flex-1 text-[13px] text-[var(--ink)]">{l.summary}</span>
                  {l.restricted && <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--ink-faint)]" aria-label="Restricted" />}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div role="tablist" aria-label="View" className="inline-flex rounded-lg bg-[var(--chip-bg)] p-0.5">
        {(["lanes", "septenniums"] as const).map((v) => (
          <button
            key={v}
            role="tab"
            aria-selected={view === v}
            onClick={() => chooseView(v)}
            className={cn("rounded-md px-3 py-1 text-xs font-medium", view === v ? "bg-[var(--card-bg)] text-[var(--ink)] shadow-sm" : "text-[var(--ink-muted)]")}
          >
            {v === "lanes" ? "Lanes" : "Septenniums"}
          </button>
        ))}
      </div>

      {!data && !error && <div className="h-48 animate-pulse rounded-xl bg-[var(--chip-bg)]" />}
      {data && data.milestones.length === 0 && view === "lanes" && (
        <p className="text-sm text-[var(--ink-muted)]">No milestones yet. Write one above, e.g. “Moved to Lyon — March 2024”, or ask Claude to add it.</p>
      )}
      {data && view === "lanes" && data.milestones.length > 0 && (
        <MilestoneLanes
          categories={categories}
          milestones={data.milestones}
          lines={data.lines}
          today={today}
          birthYear={data.birthDate ? Number(data.birthDate.slice(0, 4)) : null}
          selectedId={selected?.id ?? null}
          onSelectMilestone={(id) => setSelected({ type: "milestone", id })}
          onSelectLine={(id) => setSelected({ type: "line", id })}
        />
      )}
      {data && view === "septenniums" && (
        <MilestoneSeptenniums
          milestones={data.milestones}
          lines={data.lines}
          birthDate={data.birthDate}
          today={today}
          onSelectMilestone={(id) => setSelected({ type: "milestone", id })}
          onSelectLine={(id) => setSelected({ type: "line", id })}
        />
      )}

      {selectedLine && (
        <section aria-label={selectedLine.title} className="space-y-3 rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 shadow-[var(--card-shadow)]">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: CATEGORY_COLOR[selectedLine.category] }}>
                {CATEGORY_LABEL[selectedLine.category]}{selectedLine.kind !== "OTHER" && ` · ${selectedLine.kind === "MEDICATION" ? "Medication" : "Condition"}`}
              </p>
              <h2 className="text-base font-semibold text-[var(--ink)]">{selectedLine.title}</h2>
              <p className="text-[13px] text-[var(--ink-soft)]">{selectedLine.summary}</p>
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setSelected(null)}><X className="h-4 w-4" /></Button>
          </div>
          <ul className="space-y-1">
            {lineMilestones.map((m) => <MilestoneRow key={m.id} m={m} onEdit={() => setEditing(m)} onArchive={() => void archive(m)} />)}
          </ul>
          <MilestoneQuickAdd
            categories={categories}
            compact
            lineId={selectedLine.id}
            onSaved={saved}
            placeholder={selectedLine.kind === "MEDICATION" ? `Increased ${selectedLine.title} to 20 mg — today` : `Ended ${selectedLine.title} — Jan 2025`}
          />
        </section>
      )}

      {selectedMilestone && (
        <section aria-label={selectedMilestone.title} className="rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] p-4 shadow-[var(--card-shadow)]">
          <div className="flex items-start justify-between gap-2">
            <ul className="min-w-0 flex-1"><MilestoneRow m={selectedMilestone} onEdit={() => setEditing(selectedMilestone)} onArchive={() => void archive(selectedMilestone)} /></ul>
            <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setSelected(null)}><X className="h-4 w-4" /></Button>
          </div>
        </section>
      )}

      <MilestoneEditDialog
        categories={categories}
        milestone={editing}
        onClose={() => setEditing(null)}
        onSaved={(msg) => {
          setEditing(null)
          saved(msg)
        }}
      />
    </div>
  )
}

function MilestoneRow({ m, onEdit, onArchive }: { m: MilestoneItem; onEdit: () => void; onArchive: () => void }) {
  const href = evidenceHref(m.evidence)
  return (
    <li className="group flex items-start gap-2 rounded-md px-1 py-1 hover:bg-[var(--shell-hover)]">
      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[m.category as MilestoneCategory] }} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] text-[var(--ink)]">
          {m.title} <McpBadge record={m} />
        </p>
        <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-muted)]">
          <span>{formatMilestoneDate(m.date, m.datePrecision)}</span>
          <span>{KIND_LABEL[m.kind]}</span>
          {m.dose && <span>{m.dose}</span>}
          {m.project && <span>{m.project.name}</span>}
          {m.evidence && href && (
            <Link href={href} target={m.evidence.type === "NOTE" ? undefined : "_blank"} className="inline-flex items-center gap-0.5 text-[var(--brand)] hover:underline">
              {m.evidence.label ?? EVIDENCE_LABEL[m.evidence.type]} <ExternalLink className="h-3 w-3" />
            </Link>
          )}
        </p>
        {m.details && <p className="mt-0.5 whitespace-pre-wrap text-[12px] text-[var(--ink-soft)]">{m.details}</p>}
      </div>
      <div className="flex shrink-0 gap-0.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
        <Button variant="ghost" size="icon-xs" aria-label={`Edit ${m.title}`} onClick={onEdit}><Pencil /></Button>
        <Button variant="ghost" size="icon-xs" aria-label={`Archive ${m.title}`} onClick={onArchive}><Archive /></Button>
      </div>
    </li>
  )
}
