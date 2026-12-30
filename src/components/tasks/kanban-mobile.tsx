"use client"

import { cn } from "@/lib/utils"
import type { KanbanColumn } from "@/types/task"

// MOB-01 phone Kanban (mockups/telemovel.html, screen 1): one day at a time,
// a chip row to switch day, and a "N overdue · Review →" strip on top.

export type DayChip = { id: string; label: string; count: number; tone: "overdue" | "today" | "normal" }

const open = (c: KanbanColumn) => c.tasks.filter((t) => t.status !== "DONE").length

/** Overdue (when it has tasks) · Today · Tomorrow · next days · Inbox (when it has tasks). */
export function buildDayChips(overdue: KanbanColumn, days: KanbanColumn[], inbox: KanbanColumn): DayChip[] {
  const chips: DayChip[] = []
  if (open(overdue) > 0) chips.push({ id: overdue.id, label: "Overdue", count: open(overdue), tone: "overdue" })
  days.forEach((d, i) => {
    const label =
      i === 0 ? "Today"
      : i === 1 ? "Tomorrow"
      : d.date ? `${d.date.toLocaleDateString("en-US", { weekday: "short" })} ${d.date.getDate()}` : d.label
    chips.push({ id: d.id, label, count: open(d), tone: i === 0 ? "today" : "normal" })
  })
  if (open(inbox) > 0) chips.push({ id: inbox.id, label: "Inbox", count: open(inbox), tone: "normal" })
  return chips
}

export function DayChips({ chips, selected, onSelect }: { chips: DayChip[]; selected: string; onSelect: (id: string) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Day"
      className="-mx-3 flex gap-1.5 overflow-x-auto px-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {chips.map((c) => {
        const active = c.id === selected
        return (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect(c.id)}
            className={cn(
              "shrink-0 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11.5px] transition-colors",
              active
                ? "border-transparent bg-[var(--day-chip-active-bg)] text-[var(--day-chip-active-ink)]"
                : "border-[var(--shell-line)] bg-[var(--card-bg)] text-[var(--ink)]",
              !active && c.tone === "overdue" && "text-[var(--danger)]",
            )}
          >
            {c.label}
            {c.count > 0 && <span className="ml-1 opacity-60 tabular-nums">{c.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** "N overdue · Review →": opens Review overdue (TSK-11). */
export function OverdueStrip({ count, onReview }: { count: number; onReview: () => void }) {
  if (count <= 0) return null
  return (
    <button
      type="button"
      onClick={onReview}
      className="mb-2 flex w-full items-center justify-between rounded-[10px] border border-[var(--overdue-strip-border)] bg-[var(--overdue-strip-bg)] px-2.5 py-2 text-left text-[12px] text-[var(--ink)]"
    >
      <span>{count} overdue</span>
      <b className="text-[var(--brand)]">Review →</b>
    </button>
  )
}
