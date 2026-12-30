import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ findUnique: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: { waitlistEntry: { findUnique: m.findUnique } } }))

import { canAccess, waitlistAccessEnabled } from "@/lib/access"
import { isAccessAllowed } from "../../../mcp-server/src/access"
import { betaInviteMessage } from "@/lib/mailer"
import { runWaitlist, type WaitlistDb } from "../../../prisma/waitlist"

beforeEach(() => {
  m.findUnique.mockReset().mockResolvedValue(null)
  for (const k of ["FEATURE_WAITLIST_ACCESS", "ALLOWED_EMAILS", "APP_URL", "BETTER_AUTH_URL", "AUTH_URL"]) vi.stubEnv(k, "")
})
afterEach(() => vi.unstubAllEnvs())

describe("canAccess (L12)", () => {
  it("without the waitlist gate it is ALLOWED_EMAILS, and never asks the database", async () => {
    expect(waitlistAccessEnabled()).toBe(false)
    expect(await canAccess("anyone@example.com")).toBe(true)
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com")
    expect(await canAccess("Owner@Example.com")).toBe(true)
    expect(await canAccess("anyone@example.com")).toBe(false)
    expect(m.findUnique).not.toHaveBeenCalled()
  })
  it("with the gate, an empty list closes the instance and invited entries get in", async () => {
    vi.stubEnv("FEATURE_WAITLIST_ACCESS", "true")
    expect(await canAccess(null)).toBe(false)
    expect(await canAccess("ana@example.com")).toBe(false)
    m.findUnique.mockResolvedValueOnce({ status: "pending" })
    expect(await canAccess("ana@example.com")).toBe(false)
    m.findUnique.mockResolvedValueOnce({ status: "invited" })
    expect(await canAccess(" Ana@Example.com ")).toBe(true)
    expect(m.findUnique).toHaveBeenLastCalledWith({ where: { email: "ana@example.com" }, select: { status: true } })
  })
  it("with the gate, ALLOWED_EMAILS still lets the owner in without a waitlist entry", async () => {
    vi.stubEnv("FEATURE_WAITLIST_ACCESS", "1")
    vi.stubEnv("ALLOWED_EMAILS", "owner@example.com")
    expect(await canAccess("owner@example.com")).toBe(true)
    expect(m.findUnique).not.toHaveBeenCalled()
  })
})

describe("MCP isAccessAllowed mirrors canAccess", () => {
  it("same rules, from the joined email and waitlist status", () => {
    expect(isAccessAllowed("a@example.com", null, {})).toBe(true)
    expect(isAccessAllowed("a@example.com", null, { ALLOWED_EMAILS: "b@example.com" })).toBe(false)
    const gate = { FEATURE_WAITLIST_ACCESS: "true" }
    expect(isAccessAllowed("a@example.com", null, gate)).toBe(false)
    expect(isAccessAllowed("a@example.com", "pending", gate)).toBe(false)
    expect(isAccessAllowed("a@example.com", "invited", gate)).toBe(true)
    expect(isAccessAllowed("B@example.com", null, { ...gate, ALLOWED_EMAILS: "b@example.com" })).toBe(true)
    expect(isAccessAllowed(null, "invited", gate)).toBe(false)
  })
})

describe("prisma/waitlist.ts", () => {
  const fake = () => {
    const db = {
      waitlistEntry: {
        findMany: vi.fn(async () => [
          { email: "ana@example.com", status: "pending", useCase: "client\nmeetings", source: "landing", createdAt: new Date("2026-10-19T10:00:00Z"), invitedAt: null },
        ]),
        upsert: vi.fn(async () => ({})),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    }
    return db
  }
  const at = new Date("2026-10-20T09:00:00Z")

  it("lists entries, optionally by status", async () => {
    const db = fake(); const lines: string[] = []
    expect(await runWaitlist(["list", "pending"], { db: db as unknown as WaitlistDb, log: (l) => lines.push(l) })).toBe(0)
    expect(db.waitlistEntry.findMany).toHaveBeenCalledWith({ where: { status: "pending" }, orderBy: { createdAt: "asc" } })
    expect(lines).toEqual(["2026-10-19  pending   ana@example.com  · client meetings", "1 entry"])
  })
  it("invite marks the address invited (adding it if new) and emails it when SMTP is set", async () => {
    const db = fake(); const lines: string[] = []; const mail = vi.fn(async () => {})
    await runWaitlist(["invite", "Ana@Example.com"], { db: db as unknown as WaitlistDb, log: (l) => lines.push(l), mail, now: () => at })
    expect(db.waitlistEntry.upsert).toHaveBeenCalledWith({
      where: { email: "ana@example.com" },
      create: { email: "ana@example.com", status: "invited", source: "manual", invitedAt: at },
      update: { status: "invited", invitedAt: at },
    })
    expect(mail).toHaveBeenCalledWith(expect.objectContaining({ to: "ana@example.com", subject: "Your Kogno beta invite" }))
    expect(lines).toEqual(["invited ana@example.com (email sent)"])
    lines.length = 0
    await runWaitlist(["invite", "bo@example.com"], { db: db as unknown as WaitlistDb, log: (l) => lines.push(l), now: () => at })
    expect(lines[0]).toMatch(/no SMTP_URL/)
  })
  it("revoke puts the entry back to pending; bad commands print the usage", async () => {
    const db = fake(); const lines: string[] = []
    expect(await runWaitlist(["revoke", "ana@example.com"], { db: db as unknown as WaitlistDb, log: (l) => lines.push(l) })).toBe(0)
    expect(db.waitlistEntry.updateMany).toHaveBeenCalledWith({ where: { email: "ana@example.com" }, data: { status: "pending", invitedAt: null } })
    db.waitlistEntry.updateMany.mockResolvedValueOnce({ count: 0 })
    expect(await runWaitlist(["revoke", "x@example.com"], { db: db as unknown as WaitlistDb, log: (l) => lines.push(l) })).toBe(1)
    expect(await runWaitlist(["invite"], { db: db as unknown as WaitlistDb, log: (l) => lines.push(l) })).toBe(2)
    expect(lines.at(-1)).toMatch(/^usage/)
  })
  it("the invite email links to the instance's login page", () => {
    vi.stubEnv("APP_URL", "https://cloud.example.com")
    const msg = betaInviteMessage("ana@example.com")
    expect(msg.text).toContain("https://cloud.example.com/login")
    expect(msg.html).toContain("Sign in to cloud.example.com")
  })
})
