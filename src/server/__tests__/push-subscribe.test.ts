import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
}))
vi.mock("@/lib/prisma", () => ({
  prisma: { pushSubscription: { findUnique: m.findUnique, update: m.update, create: m.create } },
}))
vi.mock("@/lib/calendar", () => ({ fetchCalendarEvents: vi.fn(), toMeetingCandidates: vi.fn() }))
vi.mock("@/server/services/calendar-suggestions", () => ({
  getNotificationSettings: vi.fn(),
  recordSeriesOutcome: vi.fn(),
  setSeriesLevel: vi.fn(),
}))

import { isAllowedPushEndpoint, subscribe } from "../services/push"

const keys = { p256dh: "p", auth: "a" }

describe("isAllowedPushEndpoint", () => {
  it("accepts the browsers' push services", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true)
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true)
    expect(isAllowedPushEndpoint("https://wns2-db5p.notify.windows.com/w/?token=x")).toBe(true)
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QGx")).toBe(true)
    expect(isAllowedPushEndpoint("https://api.push.apple.com/x")).toBe(true)
  })

  it("refuses anything else", () => {
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false)
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest")).toBe(false)
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.com/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://evilpush.apple.com/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://user@fcm.googleapis.com/x")).toBe(false)
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false)
    expect(isAllowedPushEndpoint("not a url")).toBe(false)
  })
})

describe("subscribe", () => {
  beforeEach(() => vi.clearAllMocks())

  it("refuses an endpoint outside the allowlist", async () => {
    await expect(subscribe("ws1", { endpoint: "https://attacker.example/x", keys }, "DESKTOP")).rejects.toMatchObject({ status: 400 })
    expect(m.create).not.toHaveBeenCalled()
  })

  it("never moves another workspace's device", async () => {
    m.findUnique.mockResolvedValue({ id: "s1", workspaceId: "other" })
    await expect(subscribe("ws1", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }, "DESKTOP")).rejects.toMatchObject({ status: 409 })
    expect(m.update).not.toHaveBeenCalled()
  })

  it("re-enables the same workspace's device", async () => {
    m.findUnique.mockResolvedValue({ id: "s1", workspaceId: "ws1" })
    m.update.mockResolvedValue({ id: "s1" })
    await subscribe("ws1", { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys }, "MOBILE")
    expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "s1" }, data: expect.objectContaining({ archivedAt: null }) }))
    expect(m.update.mock.calls[0][0].data.workspaceId).toBeUndefined()
  })

  it("creates a new device", async () => {
    m.findUnique.mockResolvedValue(null)
    m.create.mockResolvedValue({ id: "s2" })
    await subscribe("ws1", { endpoint: "https://fcm.googleapis.com/fcm/send/new", keys }, "DESKTOP")
    expect(m.create).toHaveBeenCalledWith({ data: expect.objectContaining({ workspaceId: "ws1" }) })
  })
})
