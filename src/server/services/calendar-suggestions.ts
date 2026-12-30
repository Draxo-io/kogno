/**
 * Calendar suggestions service (NOT-10, NOT-11, NOT-14): the "Now on your
 * calendar" bar, per-occurrence "Not now", the per-series rules (ALL |
 * BAR_ONLY | NEVER), the ignore counter behind "Stop notifying?", and the
 * notification settings. Everything is stored server-side, per workspace.
 */

import { prisma } from "@/lib/prisma"
import { fetchCalendarEvent, fetchCalendarEvents, toMeetingCandidates, type MeetingCandidate } from "@/lib/calendar"
import { describeRecurrence, seriesIdOf } from "@/lib/calendar-series"
import { barAllowed, nextIgnoreCount, shouldSuggestSilence, type SeriesLevel, type SuggestionOutcome } from "@/lib/notification-rules"
import { invalid } from "./errors"

/** The bar shows events running now or ended up to this long ago. */
export const BAR_LOOKBACK_HOURS = 2

export type NotificationSettingsView = Awaited<ReturnType<typeof getNotificationSettings>>

export async function getNotificationSettings(workspaceId: string) {
  const row = await prisma.notificationSettings.findUnique({ where: { workspaceId } })
  return row ?? {
    workspaceId,
    barEnabled: true,
    barIncludeNoGuests: true,
    desktopPush: true,
    mobilePush: true,
    mobileStartPush: true,
    pushOnlyWithGuests: true,
    pushOnlyKnownPeople: false,
    minDurationMin: 0,
    quietStart: null as string | null,
    quietEnd: null as string | null,
    muteWeekends: false,
    timeZone: "Europe/Lisbon",
    updatedAt: new Date(0),
  }
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
const BOOLEAN_KEYS = ["barEnabled", "barIncludeNoGuests", "desktopPush", "mobilePush", "mobileStartPush", "pushOnlyWithGuests", "pushOnlyKnownPeople", "muteWeekends"] as const

export async function updateNotificationSettings(workspaceId: string, input: Record<string, unknown>) {
  const data: Record<string, unknown> = {}
  for (const k of BOOLEAN_KEYS) if (typeof input[k] === "boolean") data[k] = input[k]
  if (input.minDurationMin !== undefined) {
    const n = Number(input.minDurationMin)
    if (!Number.isInteger(n) || n < 0 || n > 600) throw invalid("minDurationMin must be 0–600")
    data.minDurationMin = n
  }
  for (const k of ["quietStart", "quietEnd"] as const) {
    if (input[k] === null || input[k] === "") data[k] = null
    else if (typeof input[k] === "string") {
      if (!HHMM.test(input[k] as string)) throw invalid(`${k} must be HH:MM`)
      data[k] = input[k]
    }
  }
  if (typeof input.timeZone === "string" && input.timeZone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timeZone })
    } catch {
      throw invalid("Unknown time zone")
    }
    data.timeZone = input.timeZone
  }
  return prisma.notificationSettings.upsert({
    where: { workspaceId },
    create: { workspaceId, ...data },
    update: data,
  })
}

// ─── Series rules ─────────────────────────────────────────

export async function listSeriesRules(workspaceId: string) {
  return prisma.calendarSeriesRule.findMany({
    where: { workspaceId, level: { not: null } },
    orderBy: { updatedAt: "desc" },
  })
}

/**
 * Sets (or with `null` clears: "Suggest again") the level of a series. The
 * recurrence label comes from the series' master event when it can be read.
 */
export async function setSeriesLevel(
  workspaceId: string,
  input: { seriesId: string; title?: string | null; level: SeriesLevel | null; userId?: string },
) {
  if (!input.seriesId) throw invalid("seriesId is required")
  let recurrence: string | null | undefined
  if (input.level && input.userId) {
    const master = await fetchCalendarEvent(input.userId, input.seriesId).catch(() => null)
    recurrence = describeRecurrence(master?.recurrence)
  }
  return prisma.calendarSeriesRule.upsert({
    where: { workspaceId_seriesId: { workspaceId, seriesId: input.seriesId } },
    create: {
      workspaceId,
      seriesId: input.seriesId,
      title: input.title?.trim() || "Recurring event",
      level: input.level,
      recurrence: recurrence ?? null,
      ignoreCount: 0,
    },
    update: {
      level: input.level,
      ...(input.title?.trim() && { title: input.title.trim() }),
      ...(recurrence !== undefined && { recurrence }),
      ignoreCount: 0,
    },
  })
}

/** "Stop notifying?" → "Keep notifying": counts from zero, asks again only after new ignores. */
export async function keepNotifying(workspaceId: string, seriesId: string) {
  await prisma.calendarSeriesRule.updateMany({
    where: { workspaceId, seriesId },
    data: { ignoreCount: 0, silenceAskedAt: new Date() },
  })
}

/** Applies an outcome of a suggestion to the series counter (creating its row if needed). */
export async function recordSeriesOutcome(
  workspaceId: string,
  seriesId: string | null,
  outcome: SuggestionOutcome,
  title?: string | null,
) {
  if (!seriesId) return
  const rule = await prisma.calendarSeriesRule.findUnique({ where: { workspaceId_seriesId: { workspaceId, seriesId } } })
  const ignoreCount = nextIgnoreCount(rule?.ignoreCount ?? 0, outcome)
  if (rule && rule.ignoreCount === ignoreCount) return
  if (!rule && outcome !== "ignored") return
  await prisma.calendarSeriesRule.upsert({
    where: { workspaceId_seriesId: { workspaceId, seriesId } },
    create: { workspaceId, seriesId, title: title?.trim() || "Recurring event", level: null, ignoreCount, lastIgnoredAt: new Date() },
    update: { ignoreCount, ...(outcome === "ignored" && { lastIgnoredAt: new Date() }) },
  })
}

/** A note was written for this event: the series is not being ignored. */
export async function noteWrittenForEvent(workspaceId: string, eventId: string | null | undefined) {
  const seriesId = seriesIdOf(eventId)
  if (seriesId) await recordSeriesOutcome(workspaceId, seriesId, "noted")
}

// ─── "Not now" ────────────────────────────────────────────

/** Hides one occurrence (server-side), and counts as an ignore for its series. */
export async function dismissOccurrence(workspaceId: string, eventId: string, title?: string | null) {
  if (!eventId) throw invalid("eventId is required")
  const existing = await prisma.calendarDismissal.findUnique({ where: { workspaceId_eventId: { workspaceId, eventId } } })
  if (existing && !existing.undoneAt) return existing
  const row = existing
    ? await prisma.calendarDismissal.update({ where: { id: existing.id }, data: { undoneAt: null } })
    : await prisma.calendarDismissal.create({ data: { workspaceId, eventId } })
  await recordSeriesOutcome(workspaceId, seriesIdOf(eventId), "ignored", title)
  return row
}

/** Undo of "Not now". */
export async function undismissOccurrence(workspaceId: string, eventId: string) {
  const existing = await prisma.calendarDismissal.findUnique({ where: { workspaceId_eventId: { workspaceId, eventId } } })
  if (!existing || existing.undoneAt) return
  await prisma.calendarDismissal.update({ where: { id: existing.id }, data: { undoneAt: new Date() } })
  const seriesId = seriesIdOf(eventId)
  if (seriesId) {
    await prisma.calendarSeriesRule.updateMany({
      where: { workspaceId, seriesId, ignoreCount: { gt: 0 } },
      data: { ignoreCount: { decrement: 1 } },
    })
  }
}

// ─── The bar ──────────────────────────────────────────────

export interface BarItem extends MeetingCandidate {
  recurring: boolean
  level: SeriesLevel | null
  suggestSilence: boolean
  ignoreCount: number
}

/** NOT-22 (C): the bar announces the next meeting from this long before it starts. */
export const BAR_LOOKAHEAD_MIN = 60

/** The next meeting, announced in the bar ("In 30 min: …"). */
export interface BarNext extends MeetingCandidate {
  /** Minutes until it starts (≥ 0). */
  startsInMin: number
}

/**
 * What the bar shows now: events running or ended < 2 h ago without minutes
 * (an agenda alone doesn't hide it: "+ Note" writes into that agenda), not
 * dismissed, allowed by their series rule and by the settings; and (NOT-22)
 * `next`, the first meeting starting in the next 60 min, under the same rules.
 * One Calendar read covers both.
 */
export async function getBarItems(
  workspaceId: string,
  userId: string,
  now = new Date(),
): Promise<{ items: BarItem[]; next: BarNext | null; error?: string; settings: { barEnabled: boolean } }> {
  const settings = await getNotificationSettings(workspaceId)
  if (!settings.barEnabled) return { items: [], next: null, settings: { barEnabled: false } }
  const fetched = await fetchCalendarEvents(
    userId,
    new Date(now.getTime() - BAR_LOOKBACK_HOURS * 3600_000),
    new Date(now.getTime() + BAR_LOOKAHEAD_MIN * 60_000),
  )
  if ("error" in fetched) return { items: [], next: null, error: fetched.error, settings: { barEnabled: true } }
  const meetings = await toMeetingCandidates(workspaceId, fetched.events, { now, timeZone: settings.timeZone })

  const ids = meetings.map((m) => m.eventId)
  const seriesIds = [...new Set(meetings.map((m) => m.seriesId).filter((s): s is string => !!s))]
  const [dismissed, rules] = await Promise.all([
    ids.length
      ? prisma.calendarDismissal.findMany({ where: { workspaceId, eventId: { in: ids }, undoneAt: null }, select: { eventId: true } })
      : Promise.resolve([]),
    seriesIds.length
      ? prisma.calendarSeriesRule.findMany({ where: { workspaceId, seriesId: { in: seriesIds } } })
      : Promise.resolve([]),
  ])
  const hidden = new Set(dismissed.map((d) => d.eventId))
  const ruleBySeries = new Map(rules.map((r) => [r.seriesId, r]))
  const levelOf = (m: MeetingCandidate) => ((m.seriesId ? ruleBySeries.get(m.seriesId)?.level : null) ?? null) as SeriesLevel | null
  const shown = (m: MeetingCandidate) => !hidden.has(m.eventId) && (settings.barIncludeNoGuests || m.hasGuests) && barAllowed(levelOf(m))

  const items = meetings
    .filter((m) => m.status !== "upcoming")
    .filter((m) => (!m.existingNoteId || m.existingNoteIsDraft) && shown(m))
    .map((m) => {
      const rule = m.seriesId ? ruleBySeries.get(m.seriesId) : undefined
      return {
        ...m,
        recurring: !!m.seriesId,
        level: levelOf(m),
        ignoreCount: rule?.ignoreCount ?? 0,
        suggestSilence: shouldSuggestSilence(rule ? { ...rule, level: rule.level as SeriesLevel | null } : null),
      }
    })

  const upcoming = meetings
    .filter((m) => m.status === "upcoming" && !m.allDay && shown(m))
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  const next = upcoming
    ? { ...upcoming, startsInMin: Math.max(0, Math.round((new Date(upcoming.start).getTime() - now.getTime()) / 60_000)) }
    : null
  return { items, next, settings: { barEnabled: true } }
}
