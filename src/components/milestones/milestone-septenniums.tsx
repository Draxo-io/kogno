"use client"

import Link from "next/link"
import { CalendarDays } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatMilestoneDate, septenniums, type MilestoneCategory } from "@/lib/milestones"
import { CATEGORY_COLOR, type LineItem, type MilestoneItem } from "./milestone-types"

/**
 * Septenniums (TML-01): the life in seven-year blocks from the birth date
 * (the anthroposophic map). Each block lists its milestones and the lines
 * that ran through it. Without a birth date, a prompt to add it in Settings.
 */
export function MilestoneSeptenniums({
  milestones, lines, birthDate, today, onSelectMilestone, onSelectLine,
}: {
  milestones: MilestoneItem[]
  lines: LineItem[]
  birthDate: string | null
  today: string
  onSelectMilestone: (id: string) => void
  onSelectLine: (id: string) => void
}) {
  if (!birthDate) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--shell-line-strong)] bg-[var(--card-bg)] p-6 text-center" data-testid="septenniums-no-birth">
        <CalendarDays className="mx-auto h-6 w-6 text-[var(--ink-faint)]" />
        <p className="mt-2 text-sm font-medium text-[var(--ink)]">Add your date of birth to see your life in seven-year blocks.</p>
        <Link href="/settings#account" className="mt-3 inline-block text-sm font-medium text-[var(--brand)] hover:underline">
          Open Settings → Account
        </Link>
      </div>
    )
  }

  const blocks = septenniums(birthDate, today).reverse()
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="septenniums">
      {blocks.map((b) => {
        const items = milestones.filter((m) => !m.lineId && m.date >= b.start && m.date < b.end)
        const lineEvents = milestones.filter((m) => m.lineId && m.date >= b.start && m.date < b.end)
        // Lines that ran through the block without an event in it
        const through = lines.filter((l) => l.start && l.start < b.start && (l.end === null || l.end >= b.start) && !lineEvents.some((m) => m.lineId === l.id))
        const empty = items.length === 0 && lineEvents.length === 0 && through.length === 0
        return (
          <section
            key={b.index}
            aria-label={`Ages ${b.fromAge} to ${b.toAge}`}
            className={cn(
              "rounded-xl border bg-[var(--card-bg)] p-3 shadow-[var(--card-shadow)]",
              b.current ? "border-[var(--brand)]" : "border-[var(--card-border)]",
            )}
          >
            <header className="mb-2 flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--ink)]">Ages {b.fromAge}–{b.toAge}</h3>
              <span className="text-[11px] tabular-nums text-[var(--ink-muted)]">
                {b.start.slice(0, 4)}–{b.end.slice(0, 4)}{b.current && " · now"}
              </span>
            </header>
            {empty && <p className="text-xs text-[var(--ink-faint)]">Nothing recorded yet.</p>}
            <ul className="space-y-1">
              {[...items, ...lineEvents].sort((a, c) => a.date.localeCompare(c.date)).map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => (m.lineId ? onSelectLine(m.lineId) : onSelectMilestone(m.id))} className="flex w-full items-start gap-2 rounded-md px-1 py-0.5 text-left hover:bg-[var(--shell-hover)]">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[m.category as MilestoneCategory] }} />
                    <span className="min-w-0 flex-1 text-[13px] text-[var(--ink)]">
                      {m.title}
                      <span className="ml-1.5 text-[11px] text-[var(--ink-muted)]">{formatMilestoneDate(m.date, m.datePrecision)}</span>
                    </span>
                  </button>
                </li>
              ))}
              {through.map((l) => (
                <li key={l.id}>
                  <button type="button" onClick={() => onSelectLine(l.id)} className="flex w-full items-start gap-2 rounded-md px-1 py-0.5 text-left text-[12px] text-[var(--ink-muted)] hover:bg-[var(--shell-hover)]">
                    <span className="mt-1.5 h-0.5 w-2 shrink-0" style={{ background: CATEGORY_COLOR[l.category as MilestoneCategory] }} />
                    <span>{l.title}{l.end ? " (continued)" : " (ongoing)"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
