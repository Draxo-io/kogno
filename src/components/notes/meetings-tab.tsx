"use client"

import { Fragment, useCallback, useEffect, useRef, useState } from "react"
import { CalendarClock, Check, Eye, EyeOff, FileText, Loader2, MapPin, MoreHorizontal, PencilLine, Plus, Repeat, Video } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { toast } from "@/components/toaster"
import { Avatars } from "@/components/people/person-avatar"
import { startGoogleConsent } from "@/app/actions/google-consent"
import { useOpenMeeting } from "@/hooks/use-open-meeting"
import { cn } from "@/lib/utils"
import {
  MEETINGS_TAB_EVENT, agendaButtonLabel, agendaChipLabel, dayLabel, dayNumber, durationLabel, firstNames, minutesUntil, nowLineIndex, projectTone,
  shortDate, soonLabel, weekdayLabel,
} from "@/lib/meeting-labels"
import type { SeriesLevel } from "@/lib/notification-rules"
import type { MeetingDay, MeetingHidden, UpcomingMeeting } from "@/server/services/meetings"

/**
 * NOT-22 (A) — Notes → Meetings: the calendar's meetings of today, tomorrow
 * and the rest of the week, each with the state of its agenda. Clicking the
 * row or its button opens the agenda (or the minutes), creating it
 * pre-filled from the event when there is none. On phones the meeting
 * starting within the hour is a card at the top (the bar's "In 30 min").
 *
 * Every event is listed, with or without guests, except the ones the user
 * hid: the row's ⋯ hides this occurrence (a CalendarDismissal, like the bar's
 * "Not now") or the whole series (its rule set to NEVER, which also stops the
 * bar's suggestions and notifications). "Show hidden (N)" lists them dimmed,
 * each with Unhide.
 */

const REFRESH_MS = 5 * 60_000
const JSON_HEADERS = { "Content-Type": "application/json" }

const dismissOccurrence = (m: UpcomingMeeting) =>
  fetch("/api/calendar/dismiss", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ eventId: m.eventId, title: m.title }) })
const undismissOccurrence = (m: UpcomingMeeting) =>
  fetch(`/api/calendar/dismiss?eventId=${encodeURIComponent(m.eventId)}`, { method: "DELETE" })
const setSeriesLevel = (m: UpcomingMeeting, level: SeriesLevel | null) =>
  fetch("/api/calendar/series", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ seriesId: m.seriesId, title: m.title, level }) })

export function MeetingsTab() {
  const [days, setDays] = useState<MeetingDay[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const connectingRef = useRef(false)
  const { open, openingId } = useOpenMeeting()
  const [now, setNow] = useState(() => new Date())
  const [showHidden, setShowHidden] = useState(false)
  // A series hidden here: the level it had, so Unhide puts it back (default otherwise).
  const previousLevel = useRef(new Map<string, SeriesLevel | null>())
  const busy = useRef(new Set<string>())

  const load = useCallback(async () => {
    try {
      // Hidden meetings come too (flagged), so the toggle is instant and counts them.
      const res = await fetch("/api/calendar/upcoming?includeHidden=1")
      const data = await res.json().catch(() => ({}))
      setError(data.error ?? (res.ok ? null : "api_error"))
      setDays(data.days ?? [])
      setNow(new Date())
    } catch {
      setError("api_error")
      setDays((d) => d ?? [])
    }
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(() => { if (document.visibilityState !== "hidden") load() }, REFRESH_MS)
    // "in 30 min" counts down between loads.
    const tick = setInterval(() => setNow(new Date()), 60_000)
    window.dispatchEvent(new CustomEvent(MEETINGS_TAB_EVENT, { detail: { open: true } }))
    return () => {
      clearInterval(timer)
      clearInterval(tick)
      window.dispatchEvent(new CustomEvent(MEETINGS_TAB_EVENT, { detail: { open: false } }))
    }
  }, [load])

  /** Marks the rows locally right away; the reload then brings the server's state. */
  const mark = (match: (m: UpcomingMeeting) => boolean, hidden: MeetingHidden | undefined, seriesLevel?: SeriesLevel | null) =>
    setDays((ds) => ds && ds.map((d) => ({
      ...d,
      meetings: d.meetings.map((m) => match(m) ? { ...m, hidden, ...(seriesLevel !== undefined && { seriesLevel }) } : m),
    })))

  const guarded = async (key: string, fn: () => Promise<void>) => {
    if (busy.current.has(key)) return
    busy.current.add(key)
    try { await fn() } finally { busy.current.delete(key) }
  }

  const hideOne = (m: UpcomingMeeting) => guarded(`o:${m.eventId}`, async () => {
    mark((x) => x.eventId === m.eventId, "occurrence")
    const res = await dismissOccurrence(m).catch(() => null)
    if (!res?.ok) {
      toast({ message: "Couldn't hide the meeting. Try again." })
      return load()
    }
    toast({
      message: `Hidden “${m.title}”`,
      actions: [{ label: "Undo", onClick: async () => { mark((x) => x.eventId === m.eventId, undefined); await undismissOccurrence(m); load() } }],
    })
    load()
  })

  const hideSeries = (m: UpcomingMeeting) => guarded(`s:${m.seriesId}`, async () => {
    if (!m.seriesId) return
    const before = m.seriesLevel === "NEVER" ? null : m.seriesLevel
    previousLevel.current.set(m.seriesId, before)
    mark((x) => x.seriesId === m.seriesId, "series", "NEVER")
    const res = await setSeriesLevel(m, "NEVER").catch(() => null)
    if (!res?.ok) {
      toast({ message: "Couldn't hide the series. Try again." })
      return load()
    }
    toast({
      message: `Hidden every “${m.title}”. No more suggestions or notifications for it.`,
      actions: [{ label: "Undo", onClick: async () => {
        mark((x) => x.seriesId === m.seriesId, undefined, before)
        await setSeriesLevel(m, before)
        previousLevel.current.delete(m.seriesId!)
        load()
      } }],
    })
    load()
  })

  const unhide = (m: UpcomingMeeting) => guarded(`u:${m.eventId}`, async () => {
    if (m.hidden === "series" && m.seriesId) {
      const level = previousLevel.current.get(m.seriesId) ?? null
      mark((x) => x.seriesId === m.seriesId, undefined, level)
      // The occurrence may also have been hidden on its own: show it too.
      await Promise.all([setSeriesLevel(m, level), undismissOccurrence(m)]).catch(() => null)
      previousLevel.current.delete(m.seriesId)
      toast({ message: `“${m.title}” is back, with its suggestions` })
    } else {
      mark((x) => x.eventId === m.eventId, undefined)
      await undismissOccurrence(m).catch(() => null)
      toast({ message: `“${m.title}” is back` })
    }
    load()
  })

  const connect = async () => {
    if (connectingRef.current) return
    connectingRef.current = true
    setConnecting(true)
    const result = await startGoogleConsent("calendar", "/notes?tab=meetings")
    if ("url" in result) {
      window.location.assign(result.url)
      return
    }
    connectingRef.current = false
    setConnecting(false)
  }

  if (days === null) {
    return <div className="flex items-center justify-center p-12 text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Loading meetings…</div>
  }

  if (error === "scope_missing" || error === "no_account") {
    return (
      <div className="flex flex-col items-center gap-3 py-12 text-center text-sm text-muted-foreground">
        <CalendarClock className="h-10 w-10 opacity-30" />
        <p>Connect Google Calendar to see your upcoming meetings and prepare their agendas.</p>
        <Button size="sm" variant="outline" disabled={connecting} onClick={connect}>
          {connecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Connect Google Calendar"}
        </Button>
      </div>
    )
  }

  const all = days.flatMap((d) => d.meetings)
  const visible = all.filter((m) => !m.hidden)
  const hiddenCount = all.length - visible.length
  const soon = visible.find((m) => m.status === "upcoming" && !m.allDay && minutesUntil(m.start, now) <= 60)
  const shownDays = days
    .map((d) => ({ ...d, meetings: showHidden ? d.meetings : d.meetings.filter((m) => !m.hidden) }))
    .filter((d) => d.meetings.length > 0)

  const rowHandlers = (m: UpcomingMeeting) => ({
    opening: openingId === m.eventId,
    onOpen: () => open(m.eventId, m.agenda.noteId),
    onHideOne: () => hideOne(m),
    onHideSeries: () => hideSeries(m),
    onUnhide: () => unhide(m),
  })

  return (
    <div className="space-y-6" data-testid="meetings-tab">
      {(hiddenCount > 0 || showHidden) && (
        <div className="flex justify-end">
          <button
            type="button"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent/50 hover:text-foreground md:min-h-8"
            aria-pressed={showHidden}
            onClick={() => setShowHidden((v) => !v)}
            data-testid="meetings-hidden-toggle"
          >
            {showHidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {showHidden ? "Hide hidden" : `Show hidden (${hiddenCount})`}
          </button>
        </div>
      )}
      {error && <p className="text-sm text-muted-foreground">Couldn&apos;t read the calendar right now. Showing what we have.</p>}
      {soon && <SoonCard meeting={soon} now={now} opening={openingId === soon.eventId} onOpen={() => open(soon.eventId, soon.agenda.noteId)} />}
      {visible.length === 0 && !error && !(showHidden && hiddenCount > 0) && (
        <div className="flex flex-col items-center gap-3 py-12 text-sm text-muted-foreground">
          <CalendarClock className="h-10 w-10 opacity-30" />
          <p>No meetings for the rest of the week.</p>
        </div>
      )}

      {/* Desktop: the list, grouped Today · Tomorrow · This week. */}
      <div className="hidden space-y-6 md:block" data-testid="meetings-list">
        {shownDays.map((day) => {
          const nowAt = day.key === "today" ? nowLineIndex(day.meetings, now) : -1
          return (
            <section key={day.key}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {day.key === "today" ? `Today · ${dayLabel(day.date)}` : day.key === "tomorrow" ? `Tomorrow · ${dayLabel(day.date)}` : "This week"}
              </h2>
              <div className="overflow-hidden rounded-lg border bg-card">
                {day.meetings.map((m, i) => (
                  <Fragment key={m.eventId}>
                    {i === nowAt && <NowLine />}
                    <MeetingRow meeting={m} showWeekday={day.key === "week"} now={now} first={i === 0} {...rowHandlers(m)} />
                  </Fragment>
                ))}
                {nowAt === day.meetings.length && <NowLine />}
              </div>
            </section>
          )
        })}
      </div>

      {/* Phones: Google Calendar's "Schedule" — one block per day, the day sticky on the left. */}
      <div className="space-y-4 md:hidden" data-testid="meetings-schedule">
        <ScheduleList groups={scheduleDays(shownDays)} today={todayOf(days)} now={now} rowProps={rowHandlers} />
      </div>
    </div>
  )
}

/** The day groups of the phone's schedule: one per calendar day ("This week" split by day). */
export function scheduleDays(days: MeetingDay[]): { date: string; meetings: UpcomingMeeting[] }[] {
  const byDate = new Map<string, UpcomingMeeting[]>()
  for (const d of days) {
    for (const m of d.meetings) {
      // An all-day event that began before today belongs to today.
      const date = d.key === "today" ? d.date : m.date
      byDate.set(date, [...(byDate.get(date) ?? []), m])
    }
  }
  return [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, meetings]) => ({ date, meetings }))
}

const todayOf = (days: MeetingDay[]) => days.find((d) => d.key === "today")?.date ?? null

/**
 * The phone's schedule (Google Calendar's "Schedule" view): a sticky day
 * column, the day's meetings as blocks, the red now line in today's group.
 * Shared by Notes → Meetings and Today.
 */
export function ScheduleList({ groups, today, now, rowProps }: {
  groups: { date: string; meetings: UpcomingMeeting[] }[]
  today: string | null
  now: Date
  rowProps: (m: UpcomingMeeting) => Omit<RowProps, "meeting">
}) {
  return (
    <>
      {groups.map((day) => {
        const nowAt = day.date === today ? nowLineIndex(day.meetings, now) : -1
        return (
          <section key={day.date} className="flex gap-3" data-testid="schedule-day">
            <div className="sticky top-0 w-11 shrink-0 self-start pt-1 text-center">
              <div className={cn("text-[11px] font-medium uppercase tracking-wide", day.date === today ? "text-primary" : "text-muted-foreground")}>{weekdayLabel(day.date)}</div>
              <div className={cn(
                "mx-auto mt-0.5 flex h-9 w-9 items-center justify-center rounded-full text-xl font-medium tabular-nums",
                day.date === today ? "bg-primary text-primary-foreground" : "text-foreground",
              )}>
                {dayNumber(day.date)}
              </div>
            </div>
            <div className="min-w-0 flex-1 space-y-1.5">
              {day.meetings.map((m, i) => (
                <Fragment key={m.eventId}>
                  {i === nowAt && <NowLine />}
                  <ScheduleBlock meeting={m} {...rowProps(m)} />
                </Fragment>
              ))}
              {nowAt === day.meetings.length && <NowLine />}
            </div>
          </section>
        )
      })}
    </>
  )
}

/** The red line between today's past and upcoming meetings. */
export function NowLine() {
  return (
    <div className="relative flex h-3 items-center" role="separator" aria-label="Now" data-testid="meetings-now-line">
      <span className="absolute left-0 h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-red-500 md:left-1 md:translate-x-0" />
      <span className="h-[2px] flex-1 bg-red-500" />
    </div>
  )
}

function Platform({ m }: { m: UpcomingMeeting }) {
  if (m.locationType === "VIDEO_CALL") {
    return <span className="inline-flex items-center gap-1"><Video className="h-3 w-3" />{m.locationValue || "Video call"}</span>
  }
  if (m.locationType === "LOCATION") {
    return <span className="inline-flex items-center gap-1" title={m.locationValue ?? undefined}><MapPin className="h-3 w-3" />In person</span>
  }
  return null
}

const hasAgenda = (m: Pick<UpcomingMeeting, "agenda">) => m.agenda.state === "agenda"

export function AgendaStateButton({ meeting: m, opening, onOpen, className }: {
  meeting: Pick<UpcomingMeeting, "agenda" | "status">
  opening: boolean
  onOpen: () => void
  className?: string
}) {
  const label = agendaButtonLabel(m.agenda, m.status)
  const icon = opening
    ? <Loader2 className="h-3 w-3 animate-spin" />
    : m.agenda.state === "notes" ? <Check className="h-3 w-3" />
    : m.agenda.state === "agenda" ? <PencilLine className="h-3 w-3" />
    : m.status === "upcoming" ? <Plus className="h-3 w-3" /> : <FileText className="h-3 w-3" />
  return (
    <Button
      type="button"
      size="sm"
      // An agenda in progress is the one primary action, so those rows stand out.
      variant={m.agenda.state === "agenda" ? "default" : "outline"}
      disabled={opening}
      className={cn(
        "h-7 shrink-0 gap-1 text-xs",
        m.agenda.state === "notes" && "text-emerald-700 dark:text-emerald-400",
        className,
      )}
      onClick={(e) => { e.stopPropagation(); onOpen() }}
    >
      {icon}
      {label.replace(/^[+✓]\s*/, "")}
    </Button>
  )
}

/** "Terms v2 · CI limits", the agenda's first points under the title. */
function AgendaPreview({ m, className }: { m: UpcomingMeeting; className?: string }) {
  if (!hasAgenda(m) || !m.agenda.preview?.length) return null
  return <p className={cn("truncate text-[11.5px] text-muted-foreground", className)} data-testid="agenda-preview">{m.agenda.preview.join(" · ")}</p>
}

function HiddenTag({ m }: { m: UpcomingMeeting }) {
  if (!m.hidden) return null
  return (
    <span className="shrink-0 rounded-full bg-muted px-1.5 py-[1px] text-[10.5px] text-muted-foreground" data-testid="meeting-hidden-tag">
      {m.hidden === "series" ? "Series hidden" : "Hidden"}
    </span>
  )
}

export interface RowProps {
  meeting: UpcomingMeeting
  opening: boolean
  onOpen: () => void
  /** Without them (Today), the row has no ⋯ hide menu. */
  onHideOne?: () => void
  onHideSeries?: () => void
  onUnhide?: () => void
}

function UnhideButton({ m, onUnhide, className }: { m: UpcomingMeeting; onUnhide: () => void; className?: string }) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={cn("h-7 shrink-0 gap-1 text-xs", className)}
      title={m.hidden === "series" ? "Show this series again, with its bar suggestions and notifications" : "Show this meeting again"}
      onClick={(e) => { e.stopPropagation(); onUnhide() }}
    >
      <Eye className="h-3 w-3" /> Unhide
    </Button>
  )
}

export function MeetingRow({ meeting: m, showWeekday, now, first, opening, onOpen, onHideOne, onHideSeries, onUnhide }: RowProps & {
  showWeekday: boolean
  now: Date
  first: boolean
}) {
  const soon = soonLabel(m, now)
  const dimmed = m.status === "ended" || !!m.hidden
  const highlight = hasAgenda(m) && !m.hidden
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen() } }}
      className={cn(
        "flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors hover:bg-accent/40",
        !first && "border-t",
        highlight && "bg-primary/[0.06] shadow-[inset_3px_0_0_var(--primary)] hover:bg-primary/10 dark:bg-primary/15",
        dimmed && "opacity-55",
      )}
      data-testid="meeting-row"
      data-hidden={m.hidden}
      data-agenda={highlight ? "" : undefined}
    >
      <div className="w-14 shrink-0 text-right">
        <div className="text-sm font-medium tabular-nums">{showWeekday ? `${weekdayLabel(m.date)} ` : ""}{m.allDay ? "" : m.time}</div>
        <div className={cn("text-[11px] tabular-nums", soon ? "font-medium text-indigo-600 dark:text-indigo-400" : "text-muted-foreground")}>
          {soon ?? durationLabel(m.durationMin)}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium">{m.title}</span>
          {m.seriesId && <Repeat className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="Recurring" />}
          <HiddenTag m={m} />
        </div>
        <AgendaPreview m={m} className="mt-0.5" />
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
          {m.project && <span className="rounded-full border px-1.5 py-[1px] text-[10.5px] text-foreground/80">{m.project.name}</span>}
          {m.matchedPeople.length > 0 && <Avatars people={m.matchedPeople} max={4} size={18} />}
          <Platform m={m} />
          {m.lastOccurrence && <span>· last one: {shortDate(m.lastOccurrence)}</span>}
        </div>
      </div>
      {m.hidden && onUnhide ? (
        <UnhideButton m={m} onUnhide={onUnhide} />
      ) : (
        <>
          <AgendaStateButton meeting={m} opening={opening} onOpen={onOpen} />
          {onHideOne && onHideSeries && <HideMenu meeting={m} onHideOne={onHideOne} onHideSeries={onHideSeries} />}
        </>
      )}
    </div>
  )
}

/** Block colours by project (stable per project), neutral without one. */
const TONES = [
  "bg-sky-100 text-sky-950 dark:bg-sky-950/50 dark:text-sky-100",
  "bg-emerald-100 text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100",
  "bg-amber-100 text-amber-950 dark:bg-amber-950/50 dark:text-amber-100",
  "bg-rose-100 text-rose-950 dark:bg-rose-950/50 dark:text-rose-100",
  "bg-violet-100 text-violet-950 dark:bg-violet-950/50 dark:text-violet-100",
  "bg-teal-100 text-teal-950 dark:bg-teal-950/50 dark:text-teal-100",
]
const NEUTRAL_TONE = "bg-muted text-foreground"
const LONG_PRESS_MS = 500

/** Phones: one meeting as a coloured block; tap opens, long-press (or ⋯) hides. */
export function ScheduleBlock({ meeting: m, opening, onOpen, onHideOne, onHideSeries, onUnhide }: RowProps) {
  const canHide = !!(onHideOne && onHideSeries)
  const [menuOpen, setMenuOpen] = useState(false)
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressed = useRef(false)
  const tone = projectTone(m.project?.id, TONES.length)
  const highlight = hasAgenda(m) && !m.hidden
  const dimmed = m.status === "ended" || !!m.hidden
  const people = firstNames(m.matchedPeople)

  const cancelPress = () => { if (pressTimer.current) clearTimeout(pressTimer.current); pressTimer.current = null }
  const startPress = () => {
    longPressed.current = false
    if (m.hidden || !canHide) return
    cancelPress()
    pressTimer.current = setTimeout(() => { longPressed.current = true; setMenuOpen(true) }, LONG_PRESS_MS)
  }
  useEffect(() => cancelPress, [])

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => { if (longPressed.current) { longPressed.current = false; return } onOpen() }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen() } }}
      onPointerDown={startPress}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onPointerCancel={cancelPress}
      onContextMenu={(e) => { if (!m.hidden && canHide) { e.preventDefault(); setMenuOpen(true) } }}
      className={cn(
        "relative flex min-h-12 cursor-pointer select-none items-start gap-2 rounded-xl py-2 pl-3 pr-1 [-webkit-touch-callout:none]",
        tone == null ? NEUTRAL_TONE : TONES[tone],
        highlight && "shadow-[inset_4px_0_0_var(--primary)] ring-1 ring-primary/40",
        dimmed && "opacity-55",
      )}
      data-testid="schedule-block"
      data-hidden={m.hidden}
      data-agenda={highlight ? "" : undefined}
    >
      <div className="min-w-0 flex-1">
        <div className="text-[11.5px] font-medium tabular-nums opacity-80">
          {m.allDay ? "All day" : `${m.time}–${m.endTime}`}
        </div>
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[15px] font-medium leading-snug">{m.title}</span>
          {m.seriesId && <Repeat className="h-3 w-3 shrink-0 opacity-60" aria-label="Recurring" />}
          <HiddenTag m={m} />
        </div>
        <AgendaPreview m={m} />
        {(people || m.locationType) && (
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] opacity-75">
            {people && <span className="truncate">{people}</span>}
            <Platform m={m} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center">
        {m.hidden && onUnhide ? (
          <UnhideButton m={m} onUnhide={onUnhide} className="h-10" />
        ) : (
          <>
            <button
              type="button"
              disabled={opening}
              onClick={(e) => { e.stopPropagation(); onOpen() }}
              className="inline-flex min-h-10 items-center px-1"
              data-testid="schedule-chip"
            >
              <span className={cn(
                "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium",
                m.agenda.state === "agenda" ? "bg-primary text-primary-foreground"
                  : m.agenda.state === "notes" ? "bg-background/70 text-emerald-700 dark:text-emerald-400"
                  : "bg-background/70 text-foreground",
              )}>
                {opening && <Loader2 className="h-3 w-3 animate-spin" />}
                {agendaChipLabel(m.agenda, m.status)}
              </span>
            </button>
            {onHideOne && onHideSeries && (
              <HideMenu meeting={m} onHideOne={onHideOne} onHideSeries={onHideSeries} open={menuOpen} onOpenChange={setMenuOpen} triggerClassName="h-10 w-10" />
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** The row's ⋯: this meeting (or its series) won't have an agenda or notes. Opens by tap. */
function HideMenu({ meeting: m, onHideOne, onHideSeries, open, onOpenChange, triggerClassName }: {
  meeting: UpcomingMeeting
  onHideOne: () => void
  onHideSeries: () => void
  open?: boolean
  onOpenChange?: (open: boolean) => void
  triggerClassName?: string
}) {
  return (
    // The menu's portal still bubbles React events to the row: keep clicks, keys and presses here.
    <div className="shrink-0" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <DropdownMenu {...(open !== undefined && { open, onOpenChange: (o: boolean) => onOpenChange?.(o) })}>
        <DropdownMenuTrigger
          className={cn(
            "inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            triggerClassName,
          )}
          aria-label={`Hide options for ${m.title}`}
          title="Hide"
        >
          <MoreHorizontal className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuItem className="items-start gap-2" onClick={onHideOne} title="No agenda or notes for this meeting">
            <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="flex flex-col">
              <span>Hide this one</span>
              <span className="text-[11px] text-muted-foreground">No agenda or notes for this meeting</span>
            </span>
          </DropdownMenuItem>
          {m.seriesId && (
            <DropdownMenuItem
              className="items-start gap-2"
              onClick={onHideSeries}
              title="Same as “Never for this series”: also stops the bar's suggestions and notifications"
            >
              <Repeat className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="flex flex-col">
                <span>Hide the whole series</span>
                <span className="text-[11px] text-muted-foreground">Also stops bar suggestions and notifications</span>
              </span>
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** Phones: the meeting starting within the hour, on top of the list. */
function SoonCard({ meeting: m, now, opening, onOpen }: { meeting: UpcomingMeeting; now: Date; opening: boolean; onOpen: () => void }) {
  const until = Math.max(0, minutesUntil(m.start, now))
  return (
    <div
      className="flex items-center gap-3 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2.5 dark:border-indigo-900 dark:bg-indigo-950/30 md:hidden"
      data-testid="meeting-soon-card"
      onClick={onOpen}
    >
      <CalendarClock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] font-medium text-indigo-700 dark:text-indigo-300">In {until} min · {m.time}–{m.endTime}</div>
        <div className="truncate text-sm font-medium text-indigo-950 dark:text-indigo-100">{m.title}</div>
      </div>
      <AgendaStateButton meeting={m} opening={opening} onOpen={onOpen} />
    </div>
  )
}
