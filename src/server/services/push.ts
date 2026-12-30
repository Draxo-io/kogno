/**
 * Push notifications for meetings (NOT-12, NOT-14), over Web Push (VAPID).
 *
 * Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: or https:).
 * Without them nothing is sent and the settings page says push isn't set up.
 *
 * GET /api/cron/meeting-push (every minute) calls runMeetingPush(): for each
 * workspace with a device, it reads the calendar around now, decides with
 * src/lib/push-eligibility.ts what is due (desktop at the start, mobile at the
 * end without a note and at the start of in-person / phone meetings, "Remind
 * at end"), sends each once per device (copy: src/lib/push-payload.ts), and two
 * hours after each meeting records whether its notifications were ignored
 * (the counter behind "Stop notifying?").
 */

import webpush from "web-push"
import { prisma } from "@/lib/prisma"
import { appUrl } from "@/lib/app-url"
import { fetchCalendarEvents, toMeetingCandidates } from "@/lib/calendar"
import { duePushes, groupForDevices, type DeviceType, type DueItem } from "@/lib/push-eligibility"
import type { SeriesLevel } from "@/lib/notification-rules"
import { buildPayload } from "@/lib/push-payload"
import { getNotificationSettings, recordSeriesOutcome, setSeriesLevel } from "./calendar-suggestions"
import { invalid, ServiceError } from "./errors"

/** VAPID_SUBJECT, else mailto:PUSH_CONTACT, else mailto:admin@<instance hostname>. */
export function vapidSubject(): string {
  if (process.env.VAPID_SUBJECT) return process.env.VAPID_SUBJECT
  if (process.env.PUSH_CONTACT) return `mailto:${process.env.PUSH_CONTACT}`
  return `mailto:admin@${new URL(appUrl()).hostname}`
}

export function vapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) return null
  return { publicKey, privateKey, subject: vapidSubject() }
}

// ─── Subscriptions ────────────────────────────────────────

export interface BrowserSubscription {
  endpoint: string
  keys?: { p256dh?: string; auth?: string }
}

/**
 * Push services the browsers use (Chrome/Edge/Firefox/Safari). A subscription
 * pointing anywhere else would make the cron POST to an arbitrary host (SSRF).
 */
const PUSH_HOSTS = ["fcm.googleapis.com", "web.push.apple.com"]
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com"]

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) return false
  const host = url.hostname.toLowerCase()
  return PUSH_HOSTS.includes(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

export async function subscribe(workspaceId: string, sub: BrowserSubscription, deviceType: DeviceType, userAgent?: string | null) {
  if (!sub?.endpoint || typeof sub.endpoint !== "string" || !isAllowedPushEndpoint(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
    throw invalid("Invalid push subscription")
  }
  if (deviceType !== "DESKTOP" && deviceType !== "MOBILE") throw invalid("deviceType must be DESKTOP or MOBILE")
  const data = { p256dh: sub.keys.p256dh, auth: sub.keys.auth, deviceType, userAgent: userAgent?.slice(0, 300) ?? null }
  const existing = await prisma.pushSubscription.findUnique({ where: { endpoint: sub.endpoint }, select: { id: true, workspaceId: true } })
  if (existing) {
    // Never move a device row (and its delivery history) to another workspace.
    if (existing.workspaceId !== workspaceId) {
      throw new ServiceError(409, "This device is registered to another account. Turn notifications off there first.")
    }
    return prisma.pushSubscription.update({ where: { id: existing.id }, data: { ...data, archivedAt: null } })
  }
  return prisma.pushSubscription.create({ data: { workspaceId, endpoint: sub.endpoint, ...data } })
}

export async function unsubscribe(workspaceId: string, endpoint: string) {
  await prisma.pushSubscription.updateMany({ where: { workspaceId, endpoint }, data: { archivedAt: new Date() } })
}

/**
 * An action on a notification, from the service worker:
 *   clicked     the notification (or "Open note") was opened
 *   remind_end  "Remind at end": desktop gets a second notice at the end if
 *               still no note; the phone gets its usual end notice anyway
 *   never       "Never for this series"
 */
export async function recordPushAction(
  workspaceId: string,
  input: { action: string; eventIds?: string[]; seriesId?: string | null; endpoint?: string | null; title?: string | null; eventEnd?: string | null; userId?: string },
) {
  const eventIds = (input.eventIds ?? []).filter(Boolean)
  const sub = input.endpoint
    ? await prisma.pushSubscription.findFirst({ where: { workspaceId, endpoint: input.endpoint }, select: { id: true } })
    : null
  switch (input.action) {
    case "clicked":
      if (sub) await prisma.pushDelivery.updateMany({ where: { workspaceId, subscriptionId: sub.id, eventId: { in: eventIds }, clickedAt: null }, data: { clickedAt: new Date() } })
      return
    case "remind_end":
      if (!sub) throw invalid("Unknown device")
      for (const eventId of eventIds) {
        await prisma.pushDelivery.upsert({
          where: { subscriptionId_eventId_kind: { subscriptionId: sub.id, eventId, kind: "remind_requested" } },
          create: { workspaceId, subscriptionId: sub.id, eventId, kind: "remind_requested", seriesId: input.seriesId ?? null, eventEnd: input.eventEnd ? new Date(input.eventEnd) : null, outcome: "clicked" },
          update: {},
        })
      }
      await prisma.pushDelivery.updateMany({ where: { workspaceId, subscriptionId: sub.id, eventId: { in: eventIds }, clickedAt: null }, data: { clickedAt: new Date() } })
      return
    case "never":
      if (!input.seriesId) throw invalid("Not a recurring event")
      await setSeriesLevel(workspaceId, { seriesId: input.seriesId, title: input.title, level: "NEVER", userId: input.userId })
      return
    default:
      throw invalid(`Unknown action: ${input.action}`)
  }
}

// ─── The cron ─────────────────────────────────────────────

const MIN = 60_000
/** PushDelivery.outcome of a send the push service refused for a transient reason. */
const FAILED = "failed"

export interface PushRunReport {
  workspaces: number
  sent: number
  failed: number
  expired: number
  evaluated: number
  errors: { workspaceId: string; error: string }[]
}

export async function runMeetingPush(now = new Date()): Promise<PushRunReport> {
  const report: PushRunReport = { workspaces: 0, sent: 0, failed: 0, expired: 0, evaluated: 0, errors: [] }
  const vapid = vapidConfig()
  const subs = await prisma.pushSubscription.findMany({
    where: { archivedAt: null },
    select: { id: true, workspaceId: true, endpoint: true, p256dh: true, auth: true, deviceType: true, workspace: { select: { userId: true } } },
  })
  const byWorkspace = new Map<string, typeof subs>()
  for (const s of subs) byWorkspace.set(s.workspaceId, [...(byWorkspace.get(s.workspaceId) ?? []), s])

  if (vapid) webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey)

  for (const [workspaceId, list] of byWorkspace) {
    report.workspaces++
    try {
      if (vapid) await pushWorkspace(workspaceId, list, now, report)
      report.evaluated += await evaluateOutcomes(workspaceId, now)
    } catch (err) {
      report.errors.push({ workspaceId, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return report
}

async function pushWorkspace(
  workspaceId: string,
  subs: { id: string; endpoint: string; p256dh: string; auth: string; deviceType: DeviceType; workspace: { userId: string } }[],
  now: Date,
  report: PushRunReport,
) {
  const userId = subs[0].workspace.userId
  const settings = await getNotificationSettings(workspaceId)
  if (!settings.desktopPush && !settings.mobilePush) return
  // Events that end after now-40 min and start before now+1 min.
  const fetched = await fetchCalendarEvents(userId, new Date(now.getTime() - 40 * MIN), new Date(now.getTime() + MIN))
  if ("error" in fetched) return
  const meetings = await toMeetingCandidates(workspaceId, fetched.events, { now, timeZone: settings.timeZone })
  if (meetings.length === 0) return

  const eventIds = meetings.map((m) => m.eventId)
  const seriesIds = [...new Set(meetings.map((m) => m.seriesId).filter((s): s is string => !!s))]
  const [deliveries, rules] = await Promise.all([
    prisma.pushDelivery.findMany({ where: { workspaceId, eventId: { in: eventIds } }, select: { subscriptionId: true, eventId: true, kind: true, outcome: true } }),
    seriesIds.length ? prisma.calendarSeriesRule.findMany({ where: { workspaceId, seriesId: { in: seriesIds } } }) : Promise.resolve([]),
  ])
  const levelOf = new Map(rules.map((r) => [r.seriesId, r.level as SeriesLevel | null]))

  const due: (DueItem & { seriesId: string | null; end: string; people: string[] })[] = []
  for (const m of meetings) {
    // A "failed" send (transient push-service error) is retried on the next run.
    const mine = deliveries.filter((d) => d.eventId === m.eventId && d.outcome !== FAILED)
    const items = duePushes({
      now,
      event: {
        id: m.eventId, start: new Date(m.start), end: new Date(m.end), hasGuests: m.hasGuests,
        knownPeopleCount: m.matchedPeople.length, online: m.locationType === "VIDEO_CALL",
      },
      settings,
      level: m.seriesId ? levelOf.get(m.seriesId) ?? null : null,
      noteExists: !!m.existingNoteId && !m.existingNoteIsDraft, // an agenda (NOT-22) is not the minutes
      subscriptions: subs.map((s) => ({ id: s.id, deviceType: s.deviceType })),
      delivered: new Set(mine.map((d) => `${d.subscriptionId}:${d.kind}`)),
      remindRequested: new Set(mine.filter((d) => d.kind === "remind_requested").map((d) => d.subscriptionId)),
    })
    for (const it of items) due.push({ ...it, eventId: m.eventId, title: m.title, seriesId: m.seriesId, end: m.end, people: m.matchedPeople.map((p) => p.name) })
  }

  for (const group of groupForDevices(due)) {
    const sub = subs.find((s) => s.id === group.subscriptionId)!
    const events = group.events.map((e) => due.find((d) => d.eventId === e.eventId && d.subscriptionId === group.subscriptionId)!)
    // Claim first (unique per device, event and kind): a parallel run can't send twice.
    const claimed: string[] = []
    for (const e of events) {
      try {
        await prisma.pushDelivery.create({
          data: { workspaceId, subscriptionId: sub.id, eventId: e.eventId, seriesId: e.seriesId, kind: group.kind, eventEnd: new Date(e.end) },
        })
        claimed.push(e.eventId)
      } catch {
        // Already sent by another run — or an earlier send failed: re-claim
        // that row atomically (only one run flips "failed" back to pending).
        const retry = await prisma.pushDelivery.updateMany({
          where: { workspaceId, subscriptionId: sub.id, eventId: e.eventId, kind: group.kind, outcome: FAILED },
          data: { outcome: null, sentAt: now },
        })
        if (retry.count === 1) claimed.push(e.eventId)
      }
    }
    const toSend = events.filter((e) => claimed.includes(e.eventId))
    if (toSend.length === 0) continue
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(buildPayload(group.kind, toSend, sub.deviceType)),
        { TTL: 15 * 60, urgency: "high" },
      )
      report.sent++
      await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSuccessAt: now } })
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode
      if (status === 404 || status === 410) {
        report.expired++
        await prisma.pushSubscription.update({ where: { id: sub.id }, data: { archivedAt: now } })
      } else {
        report.failed++
        console.error(`push to ${sub.id} failed:`, err)
        // Release the claim: marked "failed", the next run sends it again and
        // evaluateOutcomes never counts it as ignored.
        await prisma.pushDelivery.updateMany({
          where: { workspaceId, subscriptionId: sub.id, eventId: { in: toSend.map((e) => e.eventId) }, kind: group.kind, outcome: null },
          data: { outcome: FAILED },
        })
      }
    }
  }
}

/**
 * Two hours after a meeting: noted, clicked or ignored — once per event, for
 * the series counter. Only rows still pending (outcome null): a "failed" send
 * never reached the device, so it can't count as ignored.
 */
async function evaluateOutcomes(workspaceId: string, now: Date): Promise<number> {
  const pending = await prisma.pushDelivery.findMany({
    where: { workspaceId, outcome: null, kind: { in: ["start", "end", "end_reminder"] }, eventEnd: { lt: new Date(now.getTime() - 120 * MIN) } },
    select: { id: true, eventId: true, seriesId: true, clickedAt: true },
    take: 200,
  })
  if (pending.length === 0) return 0
  const eventIds = [...new Set(pending.map((p) => p.eventId))]
  const noted = new Set(
    (await prisma.note.findMany({ where: { workspaceId, calendarEventId: { in: eventIds }, archivedAt: null }, select: { calendarEventId: true } }))
      .map((n) => n.calendarEventId!),
  )
  for (const eventId of eventIds) {
    const rows = pending.filter((p) => p.eventId === eventId)
    const outcome = noted.has(eventId) ? "noted" : rows.some((r) => r.clickedAt) ? "clicked" : "ignored"
    await prisma.pushDelivery.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { outcome } })
    await recordSeriesOutcome(workspaceId, rows[0].seriesId, outcome)
  }
  return eventIds.length
}
