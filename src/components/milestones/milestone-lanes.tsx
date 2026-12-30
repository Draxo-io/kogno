"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { Minus, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CATEGORY_LABEL, MILESTONE_CATEGORIES, formatMilestoneDate, lineSegments, type MilestoneCategory } from "@/lib/milestones"
import { MAX_LABEL_PX, estimateTextWidth, packRows, rowCount, stickyLabelOffset, truncateLabel } from "@/lib/lane-packing"
import { CATEGORY_COLOR, type LineItem, type MilestoneItem } from "./milestone-types"

/**
 * Lanes (TML-01): one lane per area, a horizontal timeline in years
 * (LifeCharted-style). Lines are bars from their start to their end (or
 * today) with a tick at each change; single milestones are dots. Zoom
 * changes the pixels per year; the strip scrolls sideways (also on a phone).
 */

export const ZOOM_LEVELS = [24, 48, 96, 192, 384] as const
const ROW_H = 22
const LANE_PAD = 8

function yearFraction(day: string): number {
  const [y, m, d] = day.split("-").map(Number)
  const start = Date.UTC(y, 0, 1)
  const end = Date.UTC(y + 1, 0, 1)
  return y + (Date.UTC(y, m - 1, d) - start) / (end - start)
}

interface Bar {
  lineId: string; title: string; from: number; to: number; open: boolean
  ticks: { x: number; label: string; id: string }[]; row: number; dose: string | null
  /** The name shown on the bar ("Initech · 10 mg + 16 mg") and its estimated width in px. */
  label: string; labelPx: number
}
interface Dot { id: string; title: string; x: number; label: string; row: number; text: string; textPx: number }

const BAR_LABEL_PAD = 12 // px-1.5 on both sides
const DOT_W = 10
const DOT_GAP = 4 // between the dot and its text
const MIN_GAP = 6 // px between two packed boxes

/**
 * Lays the lanes out at a zoom (px per year). Labels never run into each
 * other: each line gets its own row(s), sized to fit its name; single
 * milestones are packed into sub-rows by their dot + label box. Rows are
 * recomputed at every zoom.
 */
export function laneLayout(milestones: MilestoneItem[], lines: LineItem[], today: string, pxPerYear: number, categories: readonly MilestoneCategory[] = MILESTONE_CATEGORIES) {
  const nowX = yearFraction(today)
  const byLine = new Map<string, MilestoneItem[]>()
  for (const m of milestones) if (m.lineId) byLine.set(m.lineId, [...(byLine.get(m.lineId) ?? []), m])
  const lineById = new Map(lines.map((l) => [l.id, l]))
  const px = (yf: number) => yf * pxPerYear

  const lanes = categories.map((category) => {
    const perLine: Omit<Bar, "row">[][] = []
    for (const [lineId, ms] of byLine) {
      const line = lineById.get(lineId)
      if (!line || line.category !== category) continue
      const segs = lineSegments(ms.map((m) => ({ id: m.id, kind: m.kind, date: m.date, precision: m.datePrecision, dose: m.dose, title: m.title })))
      const bars: Omit<Bar, "row">[] = []
      for (const s of segs) {
        const first = s.start ?? s.changes[0] ?? s.end
        if (!first) continue
        const from = yearFraction(first.date)
        const to = s.end ? yearFraction(s.end.date) : nowX
        const lastDose = [...(s.start ? [s.start] : []), ...s.changes].filter((p) => p.dose).pop()?.dose ?? null
        const label = `${line.title}${lastDose ? ` · ${lastDose}` : ""}`
        bars.push({
          lineId, title: line.title, from, to: Math.max(to, from + 1 / 52), open: !s.end, dose: lastDose,
          label, labelPx: estimateTextWidth(label) + BAR_LABEL_PAD,
          ticks: s.changes.map((c) => ({ id: c.id, x: yearFraction(c.date), label: `${c.dose ?? c.title} · ${formatMilestoneDate(c.date, c.precision)}` })),
        })
      }
      if (bars.length) perLine.push(bars)
    }
    // Each line on its own row band, in order of first start; a line's own
    // periods (restarts) share it unless their names would collide.
    perLine.sort((a, b) => Math.min(...a.map((x) => x.from)) - Math.min(...b.map((x) => x.from)))
    const packedBars: Bar[] = []
    let barRows = 0
    for (const bars of perLine) {
      const packed = packRows(bars.map((bar) => ({ bar, start: px(bar.from), end: Math.max(px(bar.to), px(bar.from) + bar.labelPx) })), MIN_GAP)
      for (const p of packed) packedBars.push({ ...p.bar, row: barRows + p.row })
      barRows += rowCount(packed)
    }

    const singles = milestones.filter((m) => m.category === category && !m.lineId)
    const dotItems = singles.map((m) => {
      const x = yearFraction(m.date)
      const text = truncateLabel(m.title, MAX_LABEL_PX)
      const textPx = Math.min(MAX_LABEL_PX, estimateTextWidth(text))
      const left = px(x) - DOT_W / 2
      const dot = { id: m.id, title: m.title, x, label: formatMilestoneDate(m.date, m.datePrecision), text, textPx }
      return { dot, start: left, end: left + DOT_W + DOT_GAP + textPx }
    })
    const dots: Dot[] = packRows(dotItems, MIN_GAP).map((p) => ({ ...p.dot, row: barRows + p.row }))
    const rows = Math.max(1, barRows + rowCount(dots.map((d) => ({ row: d.row - barRows }))))
    return { category, bars: packedBars, dots, rows }
  })

  const years = [
    ...milestones.map((m) => Number(m.date.slice(0, 4))),
    Number(today.slice(0, 4)) - 5,
  ]
  const startYear = Math.min(...years)
  const endYear = Number(today.slice(0, 4)) + 1
  return { lanes, startYear, endYear, nowX }
}

export function MilestoneLanes({
  milestones, lines, today, birthYear, onSelectMilestone, onSelectLine, selectedId, categories = MILESTONE_CATEGORIES,
}: {
  milestones: MilestoneItem[]
  lines: LineItem[]
  today: string
  birthYear: number | null
  onSelectMilestone: (id: string) => void
  onSelectLine: (id: string) => void
  selectedId: string | null
  categories?: readonly MilestoneCategory[]
}) {
  const [zoom, setZoom] = useState(2)
  const pxPerYear = ZOOM_LEVELS[zoom]
  const scrollRef = useRef<HTMLDivElement>(null)
  const layout = useMemo(() => laneLayout(milestones, lines, today, pxPerYear, categories), [milestones, lines, today, pxPerYear, categories])
  const startYear = birthYear ? Math.min(birthYear, layout.startYear) : layout.startYear
  const width = (layout.endYear - startYear + 1) * pxPerYear
  const x = (yf: number) => (yf - startYear) * pxPerYear

  // The visible strip's left edge, so a bar that began earlier keeps its name in view.
  const [viewLeft, setViewLeft] = useState(0)
  const frame = useRef<number | null>(null)
  const onScroll = () => {
    if (frame.current !== null) return
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      setViewLeft(scrollRef.current?.scrollLeft ?? 0)
    })
  }
  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current) }, [])

  // Open on "now", at the right end.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollLeft = el.scrollWidth
    setViewLeft(el.scrollLeft)
  }, [zoom, startYear])

  const tickEvery = pxPerYear >= 48 ? 1 : pxPerYear >= 24 ? 5 : 10
  const yearsShown: number[] = []
  for (let y = startYear; y <= layout.endYear; y++) if (y % tickEvery === 0 || tickEvery === 1) yearsShown.push(y)

  return (
    <div className="rounded-xl border border-[var(--card-border)] bg-[var(--card-bg)] shadow-[var(--card-shadow)]" data-testid="milestone-lanes">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--shell-line)] px-3 py-2">
        <span className="text-xs text-[var(--ink-muted)]">{startYear}–{layout.endYear - 1}</span>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" aria-label="Zoom out" disabled={zoom === 0} onClick={() => setZoom((z) => Math.max(0, z - 1))}>
            <Minus className="h-3.5 w-3.5" />
          </Button>
          <span className="w-16 text-center text-[11px] text-[var(--ink-muted)]" aria-live="polite">{pxPerYear >= 96 ? "Years" : "Decades"}</span>
          <Button variant="ghost" size="icon-sm" aria-label="Zoom in" disabled={zoom === ZOOM_LEVELS.length - 1} onClick={() => setZoom((z) => Math.min(ZOOM_LEVELS.length - 1, z + 1))}>
            <Plus className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex">
        {/* Lane names */}
        <div className="w-[72px] shrink-0 border-r border-[var(--shell-line)] sm:w-[110px]">
          <div className="h-6" />
          {layout.lanes.map((lane) => (
            <div key={lane.category} className="flex items-center gap-1.5 border-t border-[var(--shell-line)] px-2 text-[11px] font-semibold text-[var(--ink-soft)]" style={{ height: lane.rows * ROW_H + LANE_PAD * 2 }}>
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: CATEGORY_COLOR[lane.category as MilestoneCategory] }} />
              <span className="truncate">{CATEGORY_LABEL[lane.category as MilestoneCategory]}</span>
            </div>
          ))}
        </div>

        {/* The strip */}
        <div ref={scrollRef} onScroll={onScroll} className="min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
          <div className="relative" style={{ width }}>
            <div className="relative h-6">
              {yearsShown.map((y) => (
                <span key={y} className="absolute top-1 -translate-x-1/2 text-[10px] tabular-nums text-[var(--ink-faint)]" style={{ left: x(y) }}>{y}</span>
              ))}
            </div>
            {/* today */}
            <div className="pointer-events-none absolute bottom-0 top-6 w-px bg-[var(--brand)] opacity-50" style={{ left: x(layout.nowX) }} aria-hidden="true" />
            {layout.lanes.map((lane) => {
              const color = CATEGORY_COLOR[lane.category as MilestoneCategory]
              return (
                <div key={lane.category} className="relative border-t border-[var(--shell-line)]" style={{ height: lane.rows * ROW_H + LANE_PAD * 2 }} data-testid={`lane-${lane.category}`}>
                  {yearsShown.map((y) => (
                    <div key={y} className="absolute bottom-0 top-0 w-px bg-[var(--shell-line)]" style={{ left: x(y) }} aria-hidden="true" />
                  ))}
                  {lane.bars.map((b, i) => {
                    const left = x(b.from)
                    const barW = Math.max(6, x(b.to) - left)
                    const offset = stickyLabelOffset(left, barW, b.labelPx, viewLeft)
                    return (
                      <button
                        key={`${b.lineId}-${i}`}
                        type="button"
                        onClick={() => onSelectLine(b.lineId)}
                        title={b.label}
                        aria-label={b.label}
                        className="absolute overflow-visible rounded-md text-left text-[11px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        style={{
                          left, width: barW, top: LANE_PAD + b.row * ROW_H + 2, height: ROW_H - 4,
                          background: `${color}26`,
                          borderWidth: b.open ? "1px 2px 1px 1px" : 1,
                          borderStyle: b.open ? "solid dashed solid solid" : "solid",
                          borderColor: `${color}${selectedId === b.lineId ? "" : "66"}`,
                        }}
                      >
                        {b.ticks.map((t) => (
                          <span key={t.id} title={t.label} className="absolute bottom-0 top-0 w-0.5" style={{ left: x(t.x) - left, background: color }} />
                        ))}
                        <span
                          className="pointer-events-none absolute inset-y-0 flex items-center whitespace-nowrap px-1.5"
                          style={{ left: offset, color }}
                          data-testid="bar-label"
                        >
                          {b.label}
                        </span>
                      </button>
                    )
                  })}
                  {lane.dots.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => onSelectMilestone(d.id)}
                      title={`${d.title} · ${d.label}`}
                      aria-label={`${d.title} · ${d.label}`}
                      className="absolute flex items-center gap-1 whitespace-nowrap text-[11px] text-[var(--ink-soft)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      style={{ left: x(d.x) - 5, top: LANE_PAD + d.row * ROW_H + 4, height: ROW_H - 8 }}
                    >
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color, boxShadow: selectedId === d.id ? `0 0 0 3px ${color}55` : undefined }} />
                      <span className="truncate" style={{ maxWidth: d.textPx }}>{d.text}</span>
                    </button>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
