import { describe, expect, it, vi } from "vitest"
import { avatarSrc } from "@/lib/avatar"
import { geminiDocsQuery } from "@/lib/gemini-notes"
import { createSharedResource } from "@/lib/shared-fetch"
import { attendeeEmails, type GoogleEvent } from "@/lib/calendar"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

describe("avatarSrc", () => {
  it("asks Gravatar for a 404 (so the initials show) at 64 px", () => {
    const src = avatarSrc("https://www.gravatar.com/avatar/abc?d=mp&s=200")
    const u = new URL(src)
    expect(u.searchParams.get("d")).toBe("404")
    expect(u.searchParams.get("s")).toBe("64")
  })

  it("asks Google for a 64 px photo", () => {
    expect(avatarSrc("https://lh3.googleusercontent.com/a/ACg8ocX=s100")).toBe("https://lh3.googleusercontent.com/a/ACg8ocX=s64")
    expect(avatarSrc("https://lh3.googleusercontent.com/cm/ABC=s100-c")).toBe("https://lh3.googleusercontent.com/cm/ABC=s64-c")
    expect(avatarSrc("https://lh3.googleusercontent.com/a/ACg8ocX")).toBe("https://lh3.googleusercontent.com/a/ACg8ocX=s64")
    expect(avatarSrc("https://lh3.googleusercontent.com/x/photo.jpg?sz=200")).toBe("https://lh3.googleusercontent.com/x/photo.jpg?sz=64")
  })

  it("leaves other hosts and bad URLs alone", () => {
    expect(avatarSrc("https://example.com/me.png")).toBe("https://example.com/me.png")
    expect(avatarSrc("not a url")).toBe("not a url")
  })
})

describe("geminiDocsQuery", () => {
  it("only lists documents the user owns", () => {
    expect(geminiDocsQuery()).toContain("'me' in owners")
    expect(geminiDocsQuery()).not.toContain("modifiedTime")
  })

  it("an incremental run lists only documents modified after the moment", () => {
    expect(geminiDocsQuery(new Date("2026-10-05T10:00:00.000Z"))).toContain("modifiedTime > '2026-10-05T10:00:00.000Z'")
  })
})

describe("attendeeEmails", () => {
  it("collects the guests' emails, lower-cased, without the user", () => {
    const ev = (attendees: GoogleEvent["attendees"]) => ({ id: "e", attendees }) as GoogleEvent
    expect(attendeeEmails([
      ev([{ email: "Me@x.com", self: true }, { email: " Ana@X.com " }]),
      ev([{ email: "ana@x.com" }, { email: "bob@y.com" }, { email: "", displayName: "No email" }]),
    ])).toEqual(["ana@x.com", "bob@y.com"])
  })
})

describe("createSharedResource", () => {
  it("shares one request between concurrent callers and serves the cache while fresh", async () => {
    const fetcher = vi.fn(async () => [1, 2])
    const r = createSharedResource(fetcher, 60_000)
    const [a, b] = await Promise.all([r.load(), r.load()])
    expect(a).toEqual([1, 2])
    expect(b).toBe(a)
    await r.load()
    expect(fetcher).toHaveBeenCalledTimes(1)
    await r.load(true)
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("keeps the last value when a refresh fails, and notifies subscribers on success", async () => {
    let n = 0
    const r = createSharedResource(async () => { n++; if (n === 2) throw new Error("offline"); return n }, 0)
    const seen: number[] = []
    r.subscribe((v) => seen.push(v))
    expect(await r.load()).toBe(1)
    expect(await r.load()).toBe(1)
    expect(await r.load()).toBe(3)
    expect(seen).toEqual([1, 3])
  })
})
