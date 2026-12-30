/**
 * push-payload.ts
 * What a meeting notification says (NOT-12): the JSON the service worker
 * (public/sw.js) shows. Pure, so the copy and the actions are tested.
 *
 *   Desktop start   "Started: X" · Open note / Remind at end / Never for this series
 *   Phone start     "Started: X" · "Ana, Rui · tap to take notes" · Open note / Remind at end
 *                   (in-person and phone meetings only; Android shows the
 *                   buttons, iOS ignores them and a tap opens the quick screen)
 *   End             "X ended" · "Tap to note what was decided."
 */

import type { DeviceType, PushKind } from "./push-eligibility"

export interface PushPayloadEvent {
  eventId: string
  title: string
  seriesId: string | null
  /** ISO instant. */
  end: string
  /** Names of the people matched to the attendees. */
  people?: string[]
}

export interface PushPayload {
  title: string
  body: string
  url: string
  tag: string
  kind: PushKind
  eventIds: string[]
  seriesId: string | null
  eventEnd: string | null
  seriesTitle: string | null
  actions: { action: string; title: string }[]
}

const MAX_NAMES = 3

/** "Bruno, Cecília" — first names, at most three, then "+N". */
export function firstNames(names: string[]): string {
  const firsts = [...new Set(names.map((n) => n.trim().split(/\s+/)[0]).filter(Boolean))]
  if (firsts.length <= MAX_NAMES) return firsts.join(", ")
  return `${firsts.slice(0, MAX_NAMES).join(", ")} +${firsts.length - MAX_NAMES}`
}

export function buildPayload(kind: PushKind, events: PushPayloadEvent[], device: DeviceType = "DESKTOP"): PushPayload {
  const first = events[0]
  const many = events.length > 1
  const base = {
    kind,
    eventIds: events.map((e) => e.eventId),
    tag: `kogno-${kind}-${first.eventId}`,
    seriesId: many ? null : first.seriesId,
    eventEnd: first.end,
    seriesTitle: many ? null : first.title,
  }
  if (kind === "start") {
    const title = many ? `Started: ${events.map((e) => e.title).join(" · ")}` : `Started: ${first.title}`
    const url = `/notes/quick?event=${encodeURIComponent(first.eventId)}&open=1`
    if (device === "MOBILE") {
      const names = many ? "" : firstNames(first.people ?? [])
      return {
        ...base,
        title,
        body: names ? `${names} · tap to take notes` : "Tap to take notes",
        url,
        actions: [
          { action: "open", title: "Open note" },
          { action: "remind_end", title: "Remind at end" },
        ],
      }
    }
    return {
      ...base,
      title,
      body: "Take notes here during the meeting.",
      url,
      actions: [
        { action: "open", title: "Open note" },
        { action: "remind_end", title: "Remind at end" },
        ...(first.seriesId && !many ? [{ action: "never", title: "Never for this series" }] : []),
      ],
    }
  }
  return {
    ...base,
    title: many ? `${events.length} meetings without a note` : `${first.title} ended`,
    body: many ? events.map((e) => e.title).join(" · ") : kind === "end_reminder" ? "Still no note. Tap to write it." : "Tap to note what was decided.",
    url: `/notes/quick?event=${encodeURIComponent(first.eventId)}`,
    actions: [],
  }
}
