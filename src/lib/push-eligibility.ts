/**
 * push-eligibility.ts
 * Which meeting notifications to send right now (NOT-12, NOT-14).
 *
 *   Desktop: at the start of the meeting ("Started: X"), once.
 *            "Remind at end" (an action on that notification) → a second one at
 *            the end, only if there is still no note — the one exception to "once".
 *   Mobile:  2 minutes after the end, only if there is still no note, once.
 *            In-person and phone meetings (no Meet/Zoom/Teams link) also notify
 *            the phone at the start, once (`mobileStartPush`) — there's no
 *            computer in front of you to take notes on.
 *   Never:   series at BAR_ONLY / NEVER, quiet hours, muted weekends, events
 *            filtered by the settings (no guests, nobody known, too short).
 *
 * Pure module, so the cron route stays a thin loop and the rules are tested.
 */

import { pushAllowed, type SeriesLevel } from "./notification-rules"

export type DeviceType = "DESKTOP" | "MOBILE"
export type PushKind = "start" | "end" | "end_reminder"

export interface PushSettings {
  desktopPush: boolean
  mobilePush: boolean
  /** Phone also at the start of in-person / phone meetings (not online calls). */
  mobileStartPush: boolean
  pushOnlyWithGuests: boolean
  pushOnlyKnownPeople: boolean
  minDurationMin: number
  quietStart: string | null
  quietEnd: string | null
  muteWeekends: boolean
  timeZone: string
}

export interface PushEvent {
  id: string
  start: Date
  end: Date
  hasGuests: boolean
  knownPeopleCount: number
  /** An online video call (Meet, Zoom, Teams…): the phone is notified only at the end. */
  online: boolean
}

export interface PushContext {
  now: Date
  event: PushEvent
  settings: PushSettings
  level: SeriesLevel | null
  noteExists: boolean
  subscriptions: { id: string; deviceType: DeviceType }[]
  /** `${subscriptionId}:${kind}` already sent for this event. */
  delivered: Set<string>
  /** Subscriptions that asked "Remind at end" for this event. */
  remindRequested: Set<string>
}

/** How long after its moment a notification may still go out (missed cron runs). */
export const SEND_WINDOW_MIN = 10
/** Mobile waits this long after the end before asking. */
export const MOBILE_END_DELAY_MIN = 2

const MIN = 60_000

/** "HH:MM" and weekday (0 = Sunday) of `now` in `timeZone`. */
export function localClock(now: Date, timeZone: string): { hhmm: string; weekday: number } {
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone, hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(now)
  } catch {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "UTC", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23",
    }).formatToParts(now)
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
  return { hhmm: `${get("hour")}:${get("minute")}`, weekday: days.indexOf(get("weekday")) }
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number)
  return h * 60 + m
}

/** True inside [start, end) — wraps past midnight when start > end ("20:00"–"08:00"). */
export function inQuietHours(now: Date, timeZone: string, start: string | null, end: string | null): boolean {
  if (!start || !end || start === end) return false
  const t = toMin(localClock(now, timeZone).hhmm)
  const s = toMin(start)
  const e = toMin(end)
  return s < e ? t >= s && t < e : t >= s || t < e
}

export function isMutedNow(now: Date, s: Pick<PushSettings, "quietStart" | "quietEnd" | "muteWeekends" | "timeZone">): boolean {
  if (inQuietHours(now, s.timeZone, s.quietStart, s.quietEnd)) return true
  if (s.muteWeekends) {
    const { weekday } = localClock(now, s.timeZone)
    if (weekday === 0 || weekday === 6) return true
  }
  return false
}

/** Settings and series rule allow notifying about this event at all. */
export function eventNotifiable(event: PushEvent, settings: PushSettings, level: SeriesLevel | null): boolean {
  if (!pushAllowed(level)) return false
  if (settings.pushOnlyWithGuests && !event.hasGuests) return false
  if (settings.pushOnlyKnownPeople && event.knownPeopleCount === 0) return false
  const durationMin = (event.end.getTime() - event.start.getTime()) / MIN
  if (settings.minDurationMin > 0 && durationMin < settings.minDurationMin) return false
  return true
}

const within = (now: Date, at: Date, windowMin = SEND_WINDOW_MIN) =>
  now.getTime() >= at.getTime() && now.getTime() < at.getTime() + windowMin * MIN

/** The notifications due now for one event, one per device at most. */
export function duePushes(ctx: PushContext): { subscriptionId: string; kind: PushKind }[] {
  const { now, event, settings } = ctx
  if (!eventNotifiable(event, settings, ctx.level)) return []
  if (isMutedNow(now, settings)) return []

  const out: { subscriptionId: string; kind: PushKind }[] = []
  for (const sub of ctx.subscriptions) {
    const sent = (kind: PushKind) => ctx.delivered.has(`${sub.id}:${kind}`)
    if (sub.deviceType === "DESKTOP") {
      if (settings.desktopPush && within(now, event.start) && !sent("start") && now < event.end) {
        out.push({ subscriptionId: sub.id, kind: "start" })
      } else if (
        ctx.remindRequested.has(sub.id) && !ctx.noteExists && within(now, event.end) && !sent("end_reminder")
      ) {
        out.push({ subscriptionId: sub.id, kind: "end_reminder" })
      }
    } else if (settings.mobilePush) {
      if (settings.mobileStartPush && !event.online && within(now, event.start) && !sent("start") && now < event.end) {
        out.push({ subscriptionId: sub.id, kind: "start" })
      } else if (!ctx.noteExists && !sent("end") && within(now, new Date(event.end.getTime() + MOBILE_END_DELAY_MIN * MIN))) {
        // Also after a start notification ("Remind at end" or not): still no note.
        out.push({ subscriptionId: sub.id, kind: "end" })
      }
    }
  }
  return out
}

export interface DueItem {
  subscriptionId: string
  kind: PushKind
  eventId: string
  title: string
}

/** "Back-to-back meetings become one notification": one payload per device and kind. */
export function groupForDevices(items: DueItem[]): { subscriptionId: string; kind: PushKind; events: { eventId: string; title: string }[] }[] {
  const groups = new Map<string, { subscriptionId: string; kind: PushKind; events: { eventId: string; title: string }[] }>()
  for (const it of items) {
    const key = `${it.subscriptionId}:${it.kind}`
    const g = groups.get(key) ?? { subscriptionId: it.subscriptionId, kind: it.kind, events: [] }
    g.events.push({ eventId: it.eventId, title: it.title })
    groups.set(key, g)
  }
  return [...groups.values()]
}

/** Desktop or mobile, from the browser's user agent (when notifications are turned on). */
export function detectDeviceType(userAgent: string, touchPoints = 0): DeviceType {
  if (/Mobi|Android|iPhone|iPod/i.test(userAgent)) return "MOBILE"
  // iPadOS reports a Mac user agent; touch points give it away.
  if (/iPad/i.test(userAgent) || (/Macintosh/i.test(userAgent) && touchPoints > 1)) return "MOBILE"
  return "DESKTOP"
}
