import { describe, expect, it } from "vitest"
import { detectDeviceType, duePushes, groupForDevices, inQuietHours, isMutedNow, type PushContext, type PushSettings } from "@/lib/push-eligibility"

const settings: PushSettings = {
  desktopPush: true, mobilePush: true, mobileStartPush: true, pushOnlyWithGuests: true, pushOnlyKnownPeople: false,
  minDurationMin: 0, quietStart: null, quietEnd: null, muteWeekends: false, timeZone: "UTC",
}
const start = new Date("2026-10-07T10:00:00Z") // a Wednesday
const end = new Date("2026-10-07T11:00:00Z")
const at = (iso: string) => new Date(iso)

function ctx(over: Partial<PushContext> = {}): PushContext {
  return {
    now: start,
    event: { id: "e1", start, end, hasGuests: true, knownPeopleCount: 1, online: true },
    settings,
    level: null,
    noteExists: false,
    subscriptions: [{ id: "desk", deviceType: "DESKTOP" }, { id: "phone", deviceType: "MOBILE" }],
    delivered: new Set(),
    remindRequested: new Set(),
    ...over,
  }
}

describe("duePushes (NOT-12)", () => {
  it("desktop at the start, mobile not yet (online call)", () => {
    expect(duePushes(ctx({ now: at("2026-10-07T10:01:00Z") }))).toEqual([{ subscriptionId: "desk", kind: "start" }])
  })

  it("mobile 2 minutes after the end, only without a note", () => {
    const now = at("2026-10-07T11:03:00Z")
    expect(duePushes(ctx({ now }))).toEqual([{ subscriptionId: "phone", kind: "end" }])
    expect(duePushes(ctx({ now, noteExists: true }))).toEqual([])
    expect(duePushes(ctx({ now: at("2026-10-07T11:01:00Z") }))).toEqual([])
  })

  it("once per device", () => {
    expect(duePushes(ctx({ now: at("2026-10-07T10:02:00Z"), delivered: new Set(["desk:start"]) }))).toEqual([])
    expect(duePushes(ctx({ now: at("2026-10-07T11:04:00Z"), delivered: new Set(["phone:end"]) }))).toEqual([])
  })

  it("desktop reminds at the end only when asked and still without a note", () => {
    const now = at("2026-10-07T11:00:30Z")
    expect(duePushes(ctx({ now, remindRequested: new Set(["desk"]) }))).toEqual([{ subscriptionId: "desk", kind: "end_reminder" }])
    expect(duePushes(ctx({ now, remindRequested: new Set(["desk"]), noteExists: true }))).toEqual([])
    expect(duePushes(ctx({ now }))).toEqual([])
  })

  it("respects the series level and the event filters", () => {
    const now = at("2026-10-07T10:01:00Z")
    expect(duePushes(ctx({ now, level: "BAR_ONLY" }))).toEqual([])
    expect(duePushes(ctx({ now, level: "NEVER" }))).toEqual([])
    expect(duePushes(ctx({ now, event: { id: "e1", start, end, hasGuests: false, knownPeopleCount: 0, online: true } }))).toEqual([])
    expect(duePushes(ctx({ now, settings: { ...settings, pushOnlyKnownPeople: true }, event: { id: "e1", start, end, hasGuests: true, knownPeopleCount: 0, online: true } }))).toEqual([])
    expect(duePushes(ctx({ now, settings: { ...settings, minDurationMin: 90 } }))).toEqual([])
    expect(duePushes(ctx({ now, settings: { ...settings, desktopPush: false } }))).toEqual([])
  })

  it("stays quiet in quiet hours and on muted weekends", () => {
    const now = at("2026-10-07T10:01:00Z")
    expect(duePushes(ctx({ now, settings: { ...settings, quietStart: "09:00", quietEnd: "12:00" } }))).toEqual([])
    const sat = new Date("2026-10-10T10:00:00Z")
    expect(isMutedNow(sat, { ...settings, muteWeekends: true })).toBe(true)
    expect(isMutedNow(now, { ...settings, muteWeekends: true })).toBe(false)
  })
})

describe("phone at the start of in-person / phone meetings", () => {
  const inPerson = { id: "e1", start, end, hasGuests: true, knownPeopleCount: 1, online: false }
  const now = at("2026-10-07T10:01:00Z")

  it("in person or by phone: desktop and phone both at the start", () => {
    expect(duePushes(ctx({ now, event: inPerson }))).toEqual([
      { subscriptionId: "desk", kind: "start" },
      { subscriptionId: "phone", kind: "start" },
    ])
  })

  it("online calls keep the phone at the end only", () => {
    expect(duePushes(ctx({ now }))).toEqual([{ subscriptionId: "desk", kind: "start" }])
  })

  it("off with the setting, or with phone notifications off", () => {
    expect(duePushes(ctx({ now, event: inPerson, settings: { ...settings, mobileStartPush: false } }))).toEqual([{ subscriptionId: "desk", kind: "start" }])
    expect(duePushes(ctx({ now, event: inPerson, settings: { ...settings, mobilePush: false } }))).toEqual([{ subscriptionId: "desk", kind: "start" }])
  })

  it("respects quiet hours, muted weekends and the series level", () => {
    expect(duePushes(ctx({ now, event: inPerson, settings: { ...settings, quietStart: "09:00", quietEnd: "12:00" } }))).toEqual([])
    const sat = { ...inPerson, start: at("2026-10-10T10:00:00Z"), end: at("2026-10-10T11:00:00Z") }
    expect(duePushes(ctx({ now: at("2026-10-10T10:01:00Z"), event: sat, settings: { ...settings, muteWeekends: true } }))).toEqual([])
    expect(duePushes(ctx({ now, event: inPerson, level: "BAR_ONLY" }))).toEqual([])
    expect(duePushes(ctx({ now, event: inPerson, level: "NEVER" }))).toEqual([])
  })

  it("once per device, and only during the send window before the end", () => {
    expect(duePushes(ctx({ now, event: inPerson, delivered: new Set(["phone:start"]) }))).toEqual([{ subscriptionId: "desk", kind: "start" }])
    expect(duePushes(ctx({ now: at("2026-10-07T10:15:00Z"), event: inPerson }))).toEqual([])
  })

  it("the end notice still comes after a start notice (with or without Remind at end) while there's no note", () => {
    const after = at("2026-10-07T11:03:00Z")
    const delivered = new Set(["phone:start", "desk:start"])
    expect(duePushes(ctx({ now: after, event: inPerson, delivered }))).toEqual([{ subscriptionId: "phone", kind: "end" }])
    expect(duePushes(ctx({ now: after, event: inPerson, delivered, remindRequested: new Set(["phone"]) }))).toEqual([{ subscriptionId: "phone", kind: "end" }])
    expect(duePushes(ctx({ now: after, event: inPerson, delivered, noteExists: true }))).toEqual([])
  })
})

describe("quiet hours", () => {
  it("wraps past midnight", () => {
    expect(inQuietHours(at("2026-10-07T22:00:00Z"), "UTC", "20:00", "08:00")).toBe(true)
    expect(inQuietHours(at("2026-10-07T07:59:00Z"), "UTC", "20:00", "08:00")).toBe(true)
    expect(inQuietHours(at("2026-10-07T08:00:00Z"), "UTC", "20:00", "08:00")).toBe(false)
  })
  it("uses the user's time zone", () => {
    // 19:30 UTC is 20:30 in Lisbon (WEST, UTC+1)
    expect(inQuietHours(at("2026-10-07T19:30:00Z"), "Europe/Lisbon", "20:00", "08:00")).toBe(true)
    expect(inQuietHours(at("2026-10-07T19:30:00Z"), "UTC", "20:00", "08:00")).toBe(false)
  })
  it("is off without both ends", () => {
    expect(inQuietHours(at("2026-10-07T22:00:00Z"), "UTC", null, "08:00")).toBe(false)
  })
})

describe("grouping and devices", () => {
  it("joins back-to-back meetings into one notification per device", () => {
    const groups = groupForDevices([
      { subscriptionId: "phone", kind: "end", eventId: "a", title: "A" },
      { subscriptionId: "phone", kind: "end", eventId: "b", title: "B" },
      { subscriptionId: "desk", kind: "start", eventId: "c", title: "C" },
    ])
    expect(groups).toHaveLength(2)
    expect(groups.find((g) => g.subscriptionId === "phone")?.events.map((e) => e.eventId)).toEqual(["a", "b"])
  })
  it("detects the device type", () => {
    expect(detectDeviceType("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe("MOBILE")
    expect(detectDeviceType("Mozilla/5.0 (Linux; Android 14) Mobile")).toBe("MOBILE")
    expect(detectDeviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)")).toBe("DESKTOP")
    expect(detectDeviceType("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("MOBILE")
  })
})
