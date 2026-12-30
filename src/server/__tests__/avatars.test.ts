import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  personFindFirst: vi.fn(),
  personFindMany: vi.fn(),
  personUpdateMany: vi.fn(),
  personUpdate: vi.fn(),
  logJournalEntry: vi.fn(),
  getGoogleAccount: vi.fn(),
  googleFetch: vi.fn(),
}))

vi.mock("@/lib/prisma", () => ({
  prisma: { person: { findFirst: m.personFindFirst, findMany: m.personFindMany, updateMany: m.personUpdateMany, update: m.personUpdate } },
}))
vi.mock("@/lib/journal", () => ({ logJournalEntry: m.logJournalEntry }))
vi.mock("@/lib/google-token", () => ({ getGoogleAccount: m.getGoogleAccount, googleFetch: m.googleFetch }))

import { findAvatar, resolvePendingAvatars, resolvePersonAvatar, savePhotoToGoogle, setManualAvatar } from "@/server/services/avatars"
import { avatarCandidates, companyDomain, googlePhotoUrl, gravatarUrl, isTrustedPhotoHost, socialHandle } from "@/lib/avatar-sources"

const image = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-type": "image/png" } })
const miss = () => new Response("nope", { status: 404, headers: { "content-type": "text/plain" } })

const person = (over: Record<string, unknown> = {}) => ({
  id: "p1", workspaceId: "ws1", name: "Miguel Torres", email: "mtorres@lawfirm.example", emails: null, twitter: null, instagram: null,
  avatarUrl: null, avatarSource: null, archivedAt: null, ...over,
})

beforeEach(() => vi.clearAllMocks())

describe("avatar sources (PPL-01)", () => {
  it("orders Gravatar, unavatar handles, then the company logo", () => {
    const c = avatarCandidates({ email: "ana@acme.pt", emails: [{ value: "ana@gmail.com" }], twitter: "@ana", instagram: "https://instagram.com/ana.l/" }, "https://avatar.example")
    expect(c.map((x) => x.source)).toEqual(["GRAVATAR", "GRAVATAR", "UNAVATAR", "UNAVATAR", "LOGO"])
    expect(c[0].url).toContain("d=404")
    expect(c[2].url).toBe("https://avatar.example/x/ana?fallback=false")
    expect(c[3].url).toBe("https://avatar.example/instagram/ana.l?fallback=false")
    expect(c[4].url).toBe("https://avatar.example/acme.pt?fallback=false")
  })

  it("never uses a personal mail provider as a logo", () => {
    expect(companyDomain("x@gmail.com")).toBeNull()
    expect(companyDomain("x@lawfirm.example")).toBe("lawfirm.example")
    expect(socialHandle("not a handle!")).toBeNull()
    expect(gravatarUrl(" A@B.com ")).toBe(gravatarUrl("a@b.com"))
  })

  it("ignores Google's generated letter placeholder", () => {
    expect(googlePhotoUrl([{ url: "https://lh3.googleusercontent.com/a/x", default: true, metadata: { primary: true } }])).toBeNull()
    expect(googlePhotoUrl([{ url: "https://lh3/d", default: true }, { url: "https://lh3/real" }])).toBe("https://lh3/real")
  })

  it("only copies photos from known hosts to Google", () => {
    expect(isTrustedPhotoHost("https://www.gravatar.com/avatar/x?d=404")).toBe(true)
    expect(isTrustedPhotoHost("https://unavatar.io/x/ana")).toBe(true)
    expect(isTrustedPhotoHost("http://www.gravatar.com/avatar/x")).toBe(false)
    expect(isTrustedPhotoHost("https://169.254.169.254/latest")).toBe(false)
  })
})

describe("avatar lookups", () => {
  it("findAvatar keeps the first real image (a 404 or a non-image is no photo)", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(miss()).mockResolvedValueOnce(new Response("<html>", { status: 200, headers: { "content-type": "text/html" } })).mockResolvedValueOnce(image())
    const r = await findAvatar([{ source: "GRAVATAR", url: "a" }, { source: "UNAVATAR", url: "b" }, { source: "LOGO", url: "c" }], fetcher)
    expect(r).toEqual({ source: "LOGO", url: "c" })
  })

  it("clears a blind Gravatar with no real photo and stores the company logo", async () => {
    m.personFindFirst.mockResolvedValue(person({ avatarUrl: "https://www.gravatar.com/avatar/abc?d=mp" }))
    const fetcher = vi.fn().mockResolvedValueOnce(miss()).mockResolvedValueOnce(image())
    const r = await resolvePersonAvatar("ws1", "p1", fetcher)
    expect(r).toMatchObject({ avatarSource: "LOGO", changed: true })
    const data = m.personUpdateMany.mock.calls[0][0]
    expect(data.where).toEqual({ id: "p1", workspaceId: "ws1" })
    expect(data.data).toMatchObject({ avatarSource: "LOGO" })
    expect(data.data.avatarUrl).toContain("lawfirm.example")
    expect(m.logJournalEntry).toHaveBeenCalledWith("ws1", "EDITED", "PERSON", "p1", expect.objectContaining({ action: "avatar", source: "LOGO" }))
  })

  it("nothing found: no URL (the UI shows the initials)", async () => {
    m.personFindFirst.mockResolvedValue(person({ email: "a@gmail.com" }))
    const r = await resolvePersonAvatar("ws1", "p1", vi.fn().mockResolvedValue(miss()))
    expect(r).toMatchObject({ avatarUrl: null, avatarSource: null, changed: false })
  })

  it("never replaces a Google or hand-set photo", async () => {
    m.personFindFirst.mockResolvedValue(person({ avatarUrl: "https://lh3.googleusercontent.com/x", avatarSource: "GOOGLE" }))
    const fetcher = vi.fn()
    await resolvePersonAvatar("ws1", "p1", fetcher)
    expect(fetcher).not.toHaveBeenCalled()
    expect(m.personUpdateMany.mock.calls[0][0].data).toMatchObject({ avatarSource: "GOOGLE" })
  })

  it("a person from another workspace is not found", async () => {
    m.personFindFirst.mockResolvedValue(null)
    await expect(resolvePersonAvatar("ws1", "zz")).rejects.toMatchObject({ status: 404 })
    expect(m.personFindFirst.mock.calls[0][0].where).toEqual({ id: "zz", workspaceId: "ws1" })
  })

  it("the batch can be scoped to one workspace", async () => {
    m.personFindMany.mockResolvedValue([])
    await resolvePendingAvatars({ workspaceId: "ws1", limit: 5 })
    expect(m.personFindMany.mock.calls[0][0]).toMatchObject({ where: { workspaceId: "ws1", archivedAt: null }, take: 5 })
  })

  it("a hand-set photo must be https and is marked MANUAL", async () => {
    m.personFindFirst.mockResolvedValue({ id: "p1", name: "A" })
    await expect(setManualAvatar("ws1", "p1", "javascript:alert(1)")).rejects.toMatchObject({ status: 400 })
    m.personUpdate.mockResolvedValue({})
    await setManualAvatar("ws1", "p1", "https://img.example/a.jpg")
    expect(m.personUpdate.mock.calls[0][0].data).toMatchObject({ avatarUrl: "https://img.example/a.jpg", avatarSource: "MANUAL" })
  })
})

describe("save photo to Google Contacts (explicit action only)", () => {
  const linked = (over: Record<string, unknown> = {}) => ({
    id: "p1", name: "Ana", avatarUrl: "https://www.gravatar.com/avatar/abc?d=404", avatarSource: "GRAVATAR",
    googleContactId: "people/c123", workspace: { userId: "u1" }, ...over,
  })

  it("asks for the contacts permission first", async () => {
    m.personFindFirst.mockResolvedValue(linked())
    m.getGoogleAccount.mockResolvedValue({ scope: "https://www.googleapis.com/auth/contacts.readonly" })
    await expect(savePhotoToGoogle("ws1", "p1", vi.fn())).rejects.toMatchObject({ status: 403, details: { code: "scope_missing" } })
    expect(m.googleFetch).not.toHaveBeenCalled()
  })

  it("uploads the photo bytes with updateContactPhoto", async () => {
    m.personFindFirst.mockResolvedValue(linked())
    m.getGoogleAccount.mockResolvedValue({ scope: "openid,https://www.googleapis.com/auth/contacts" })
    m.googleFetch.mockResolvedValue(new Response("{}", { status: 200 }))
    await savePhotoToGoogle("ws1", "p1", vi.fn().mockResolvedValue(image()))
    const [, url, init] = m.googleFetch.mock.calls[0]
    expect(url).toBe("https://people.googleapis.com/v1/people/c123:updateContactPhoto")
    expect(init.method).toBe("PATCH")
    expect(JSON.parse(init.body)).toMatchObject({ photoBytes: Buffer.from([1, 2, 3]).toString("base64") })
  })

  it("refuses without a contact, a Google photo or an unknown host", async () => {
    m.personFindFirst.mockResolvedValueOnce(linked({ googleContactId: null }))
    await expect(savePhotoToGoogle("ws1", "p1")).rejects.toMatchObject({ details: { code: "no_contact" } })
    m.personFindFirst.mockResolvedValueOnce(linked({ avatarSource: "GOOGLE" }))
    await expect(savePhotoToGoogle("ws1", "p1")).rejects.toMatchObject({ details: { code: "no_photo" } })
    m.personFindFirst.mockResolvedValueOnce(linked({ avatarUrl: "https://intranet.local/x.png", avatarSource: "MANUAL" }))
    await expect(savePhotoToGoogle("ws1", "p1")).rejects.toMatchObject({ details: { code: "untrusted" } })
  })
})
