"use client"

import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { CalendarDays } from "lucide-react"
import { addDaysTo, localDayString } from "@/lib/follow-ups"
import { cn } from "@/lib/utils"
import { avatarColor, avatarSrc, initials } from "@/lib/avatar"
import type { TaskPersonRef } from "@/types/task"

// Small pieces shared by the card, the list, the dialogs and the review:
// avatars (TSK-14), the worked/postponed counters (TSK-10 A3) and the quick
// dates menu (TSK-10 A2c, snooze).

// ─── Avatars ──────────────────────────────────────────────

export function PersonAvatar({ person, size = 18, className }: { person: Pick<TaskPersonRef, "name" | "avatarUrl"> & { id?: string }; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false)
  const common = cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ring-2 ring-[var(--card-bg)]", className)
  if (person.avatarUrl && !failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- Google Contacts photos, any host
      <img src={avatarSrc(person.avatarUrl)} alt={person.name} title={person.name} width={size} height={size} onError={() => setFailed(true)} loading="lazy" decoding="async" className={common} style={{ width: size, height: size, objectFit: "cover" }} referrerPolicy="no-referrer" />
    )
  }
  // Two initials on a colour that is always the same for the same person.
  const color = avatarColor((person as { id?: string }).id ?? person.name)
  return (
    <span title={person.name} aria-label={person.name} className={cn(common, "font-semibold")} style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.42)), background: color.bg, color: color.fg }}>
      {initials(person.name)}
    </span>
  )
}

/** Overlapping avatars; from the 4th person on, "+N". The names show on hover. */
export function AvatarStack({ people, max = 3, size = 18, onSelect }: { people: Pick<TaskPersonRef, "id" | "name" | "avatarUrl">[]; max?: number; size?: number; onSelect?: (id: string) => void }) {
  if (people.length === 0) return null
  const shown = people.length > max ? people.slice(0, max) : people
  const extra = people.length - shown.length
  return (
    <span className="inline-flex shrink-0 items-center" title={people.map((p) => p.name).join(", ")} data-testid="avatar-stack">
      {shown.map((p, i) => (
        <span key={p.id} style={{ marginLeft: i === 0 ? 0 : -Math.round(size / 3) }}
          onClick={onSelect ? (e) => { e.stopPropagation(); onSelect(p.id) } : undefined}
          className={onSelect ? "cursor-pointer" : undefined}>
          <PersonAvatar person={p} size={size} />
        </span>
      ))}
      {extra > 0 && (
        <span className="ml-1 text-[10.5px] font-medium text-[var(--ink-faint)]">+{extra}</span>
      )}
    </span>
  )
}

// ─── Counters (TSK-10 A3) ─────────────────────────────────

/**
 * Worked / postponed counters. Default: tinted chips ("↻ worked 2×");
 * `compact`: shorter chips ("↻ 2×"); `inline`: bare, muted "↻2× →13×" that
 * sit on the card's project line without taking a row of their own.
 */
export function Counters({ worked = 0, postponed = 0, compact = false, inline = false }: { worked?: number; postponed?: number; compact?: boolean; inline?: boolean }) {
  if (inline) {
    if (worked <= 0 && postponed <= 0) return null
    return (
      <span data-testid="inline-counters" className="inline-flex shrink-0 items-center gap-[5px] whitespace-nowrap text-[10.5px] tabular-nums leading-none text-[var(--ink-faint)]">
        {worked > 0 && <span data-testid="worked-count" title={`Worked on ${worked}×`}>↻{worked}×</span>}
        {postponed > 0 && <span data-testid="postponed-count" title={`Postponed ${postponed}×`}>→{postponed}×</span>}
      </span>
    )
  }
  return (
    <>
      {worked > 0 && (
        <span data-testid="worked-count" title={`Worked on ${worked}×`} className="shrink-0 rounded-[4px] bg-[var(--worked-tint)] px-[6px] py-[1.5px] text-[10.5px] font-medium text-[var(--worked)]">
          ↻ {compact ? `${worked}×` : `worked ${worked}×`}
        </span>
      )}
      {postponed > 0 && (
        <span data-testid="postponed-count" title={`Postponed ${postponed}×`} className="shrink-0 rounded-[4px] bg-[var(--postponed-tint)] px-[6px] py-[1.5px] text-[10.5px] font-medium text-[var(--postponed)]">
          → {compact ? `${postponed}×` : `postponed ${postponed}×`}
        </span>
      )}
    </>
  )
}

// ─── Quick dates ──────────────────────────────────────────

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function weekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay()
}

/** Today (optional) · Tomorrow · next Monday (when tomorrow isn't one) · Next week. */
export function quickDateOptions(today: string = localDayString(), opts: { includeToday?: boolean; snooze?: boolean } = {}): { label: string; hint: string; day: string }[] {
  const tomorrow = addDaysTo(today, 1)
  const out: { label: string; hint: string; day: string }[] = []
  if (opts.includeToday) out.push({ label: "Today", hint: WEEKDAY[weekday(today)], day: today })
  out.push({ label: "Tomorrow", hint: WEEKDAY[weekday(tomorrow)], day: tomorrow })
  // Snoozing a follow-up (acompanhamentos-v6): tomorrow, +3 days, next week, a date.
  if (opts.snooze) {
    const plus3 = addDaysTo(today, 3)
    const nextWeek = addDaysTo(today, 7)
    out.push({ label: "In 3 days", hint: `${WEEKDAY[weekday(plus3)]} ${Number(plus3.slice(8))}`, day: plus3 })
    out.push({ label: "Next week", hint: `${WEEKDAY[weekday(nextWeek)]} ${Number(nextWeek.slice(8))}`, day: nextWeek })
    return out
  }
  const toMonday = (8 - weekday(today)) % 7 || 7
  const monday = addDaysTo(today, toMonday)
  if (monday !== tomorrow) out.push({ label: "Monday", hint: String(Number(monday.slice(8))), day: monday })
  const nextWeek = addDaysTo(today, 7)
  if (nextWeek !== monday) out.push({ label: "Next week", hint: `${WEEKDAY[weekday(nextWeek)]} ${Number(nextWeek.slice(8))}`, day: nextWeek })
  return out
}

export function QuickDatesList({ title, tone = "neutral", includeToday, snooze, onPick, withNote, noDate }: {
  title: string
  tone?: "worked" | "postponed" | "neutral"
  includeToday?: boolean
  /** Follow-up snooze options (+3 days instead of Monday). */
  snooze?: boolean
  onPick: (day: string, note?: string) => void
  /** Show an optional "what I did" field (worked on it, goes to the journal). */
  withNote?: boolean
  /** FOC-01: a first option that takes the date away ("No date · project queue"). */
  noDate?: { label: string; hint?: string; onPick: () => void }
}) {
  const [custom, setCustom] = useState("")
  const [note, setNote] = useState("")
  const color = tone === "worked" ? "var(--worked)" : tone === "postponed" ? "var(--postponed)" : "var(--ink-muted)"
  const pick = (day: string) => onPick(day, note.trim() || undefined)
  return (
    <div role="menu" aria-label={title} className="w-[208px] rounded-[10px] border border-[var(--shell-line-strong)] bg-[var(--card-bg)] p-1 shadow-[var(--card-shadow-drag)]"
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      <p className="px-2 pb-1 pt-1.5 text-[11.5px] font-medium" style={{ color }}>{title}</p>
      {withNote && (
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What I did (optional)"
          className="mx-1 mb-1 w-[calc(100%-8px)] rounded-md border border-[var(--shell-line-strong)] bg-transparent px-2 py-1 text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)]" />
      )}
      {noDate && (
        <button type="button" role="menuitem" data-testid="quick-no-date" onClick={noDate.onPick}
          className="mb-0.5 flex w-full flex-col items-start rounded-md border-b border-[var(--shell-line)] px-2 py-1.5 text-left text-[12.5px] text-[var(--ink)] hover:bg-[var(--shell-hover)]">
          <span>{noDate.label}</span>{noDate.hint && <span className="text-[11px] text-[var(--ink-faint)]">{noDate.hint}</span>}
        </button>
      )}
      {quickDateOptions(undefined, { includeToday, snooze }).map((o) => (
        <button key={o.day} type="button" role="menuitem" onClick={() => pick(o.day)}
          className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px] text-[var(--ink)] hover:bg-[var(--shell-hover)]">
          <span>{o.label}</span><span className="text-[11px] text-[var(--ink-faint)]">{o.hint}</span>
        </button>
      ))}
      <div className="mt-1 flex items-center gap-1 border-t border-[var(--shell-line)] px-1 pb-0.5 pt-1.5">
        <CalendarDays className="h-3 w-3 shrink-0 text-[var(--ink-faint)]" />
        <input type="date" aria-label="Pick a date" value={custom} min={localDayString()} onChange={(e) => setCustom(e.target.value)}
          className="min-w-0 flex-1 rounded border border-[var(--shell-line-strong)] bg-transparent px-1.5 py-0.5 text-[12px] text-[var(--ink)]" />
        {custom && (
          <button type="button" onClick={() => pick(custom)} className="rounded-md bg-[var(--brand)] px-2 py-0.5 text-[11.5px] font-medium text-white">OK</button>
        )}
      </div>
    </div>
  )
}

/**
 * A QuickDatesList anchored to a trigger. `portal` renders it on <body> with
 * fixed coordinates (cards: their hover transform would trap a fixed child);
 * without it, it is absolutely positioned under the trigger (inside dialogs,
 * whose focus trap closes on presses outside them).
 */
export function QuickDatesPopover({ anchor, portal, align = "left", side = "bottom", onClose, ...list }: Parameters<typeof QuickDatesList>[0] & {
  anchor: HTMLElement | null
  portal?: boolean
  align?: "left" | "right"
  /** Opens above the trigger (dialog footers). */
  side?: "bottom" | "top"
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return
      onClose()
    }
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    const scroll = (e: Event) => { if (portal && !ref.current?.contains(e.target as Node)) onClose() }
    document.addEventListener("mousedown", down)
    document.addEventListener("keydown", key)
    window.addEventListener("scroll", scroll, true)
    return () => {
      document.removeEventListener("mousedown", down)
      document.removeEventListener("keydown", key)
      window.removeEventListener("scroll", scroll, true)
    }
  }, [anchor, onClose, portal])

  const pick = (day: string, note?: string) => { onClose(); list.onPick(day, note) }
  const noDate = list.noDate && { ...list.noDate, onPick: () => { onClose(); list.noDate!.onPick() } }

  if (portal && anchor && typeof document !== "undefined") {
    const r = anchor.getBoundingClientRect()
    const left = Math.max(8, Math.min(align === "right" ? r.right - 208 : r.left, window.innerWidth - 216))
    return createPortal(
      <div ref={ref} style={{ position: "fixed", top: r.bottom + 4, left, zIndex: 9999 }}>
        <QuickDatesList {...list} onPick={pick} noDate={noDate} />
      </div>,
      document.body,
    )
  }
  return (
    <div ref={ref} className={cn("absolute z-50", side === "top" ? "mb-1" : "mt-1", align === "right" ? "right-0" : "left-0")} style={side === "top" ? { bottom: "100%" } : { top: "100%" }}>
      <QuickDatesList {...list} onPick={pick} noDate={noDate} />
    </div>
  )
}

// ─── "What now?" block (TSK-16) ───────────────────────────

/**
 * The state actions of a dialog, in their own bordered, tinted panel at the
 * end of the body — out of the footer, where the primary button sits right
 * under the thumb. Each action keeps its own tint (worked = green, postpone /
 * snooze = amber, complete / delivered = indigo, slightly stronger but never
 * the solid footer-primary style), so none of them reads as "close".
 */
export function WhatNowPanel({ children, extra, note }: { children: React.ReactNode; extra?: React.ReactNode; note?: React.ReactNode }) {
  return (
    <section aria-label="What now?" data-testid="what-now" className="mx-4 mb-3 rounded-[10px] border border-[var(--shell-line-strong)] bg-[var(--shell-topbar)] px-3 py-2.5">
      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--ink-muted)]">What now?</h4>
      <div className="flex flex-wrap items-stretch gap-1.5 [&>*]:min-w-[7.5rem]">{children}</div>
      {extra && <div className="mt-1.5 flex flex-wrap items-stretch gap-1.5 [&>*]:min-w-[7.5rem]">{extra}</div>}
      {note && <p className="mt-2 text-[11.5px] leading-relaxed text-[var(--ink-muted)]">{note}</p>}
    </section>
  )
}

const WHAT_NOW_TONES = {
  worked: "border-[var(--worked)]/40 bg-[var(--worked-tint)] text-[var(--worked)]",
  postpone: "border-[var(--postponed)]/40 bg-[var(--postponed-tint)] text-[var(--postponed)]",
  complete: "border-[var(--brand)]/55 bg-[var(--brand-tint-strong)] text-[var(--brand)]",
  neutral: "border-[var(--shell-line-strong)] bg-[var(--card-bg)] text-[var(--ink)]",
} as const

/** One full-width action inside <WhatNowPanel>. */
export function WhatNowButton({ tone, children, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone: keyof typeof WHAT_NOW_TONES }) {
  return (
    <button
      type="button"
      {...rest}
      className={cn(
        "inline-flex flex-1 items-center justify-center gap-1 rounded-lg border px-2 py-2 text-[12.5px] font-medium transition-colors hover:brightness-[0.97] disabled:opacity-40",
        WHAT_NOW_TONES[tone],
        className,
      )}
    >
      {children}
    </button>
  )
}

// ─── Dialog footer (TSK-16) ───────────────────────────────

/** Cancel (ghost, reverts the autosaved edits) · OK (primary, just closes). */
export function DialogFooterActions({ onCancel, onOk, state, cancelLabel = "Discard changes", busy }: {
  onCancel: () => void
  onOk: () => void
  /** The autosave indicator, shown between the two buttons. */
  state?: "idle" | "saving" | "saved" | "error"
  cancelLabel?: string
  busy?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-[var(--shell-line)] bg-[var(--shell-topbar)] px-4 py-3">
      <button type="button" data-testid="dialog-cancel" onClick={onCancel} disabled={busy}
        className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-[var(--ink-muted)] hover:bg-[var(--shell-hover)] hover:text-[var(--ink)] disabled:opacity-50">
        {cancelLabel}
      </button>
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-[var(--ink-faint)]" aria-live="polite">
          {state === "saving" ? "Saving…" : state === "error" ? "Couldn't save" : ""}
        </span>
        <button type="button" data-testid="dialog-ok" onClick={onOk}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--brand)] px-4 py-1.5 text-[12.5px] font-medium text-white">
          OK
        </button>
      </div>
    </div>
  )
}
