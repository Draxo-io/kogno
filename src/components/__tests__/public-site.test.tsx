// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { NextRequest } from "next/server"

const redirect = vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`) })
const notFound = vi.fn(() => { throw new Error("NOT_FOUND") })
vi.mock("next/navigation", () => ({ redirect: (u: string) => redirect(u), notFound: () => notFound() }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
let session: unknown = null
vi.mock("@/app/actions/waitlist", () => ({ joinWaitlistAction: vi.fn() }))
vi.mock("@/lib/session", () => ({ getOptionalSession: async () => session }))

import Home from "@/app/page"
import PublicLayout from "@/app/(public)/layout"
import PricingPage from "@/app/(public)/pricing/page"
import PrivacyPage from "@/app/(public)/privacy/page"
import TermsPage from "@/app/(public)/terms/page"
import { cloudPlansEnabled, isPublicSitePath, publicSiteEnabled, siteOperator } from "@/lib/features"
import { siteContactEmail } from "@/lib/app-url"
import { proxy, config } from "@/proxy"
import robots from "@/app/robots"
import sitemap from "@/app/sitemap"
import { generateMetadata } from "@/app/page"

beforeEach(() => {
  session = null
  redirect.mockClear(); notFound.mockClear()
  for (const k of ["FEATURE_PUBLIC_SITE", "FEATURE_CLOUD_PLANS", "SITE_OPERATOR", "SITE_CONTACT_EMAIL", "APP_URL", "BETTER_AUTH_URL", "AUTH_URL"]) vi.stubEnv(k, "")
})
afterEach(() => { cleanup(); vi.unstubAllEnvs() })

describe("public site flag (L09)", () => {
  it("is off by default and on only for an explicit yes", () => {
    expect(publicSiteEnabled()).toBe(false)
    vi.stubEnv("FEATURE_PUBLIC_SITE", "false")
    expect(publicSiteEnabled()).toBe(false)
    vi.stubEnv("FEATURE_PUBLIC_SITE", " TRUE ")
    expect(publicSiteEnabled()).toBe(true)
  })
  it("knows the public paths, with or without a trailing slash", () => {
    for (const p of ["/", "/pricing", "/privacy/", "/terms"]) expect(isPublicSitePath(p)).toBe(true)
    for (const p of ["/today", "/pricing/x", "/login", "/notes"]) expect(isPublicSitePath(p)).toBe(false)
  })
  it("operator and contact come from the environment", () => {
    expect(siteOperator()).toBe("the operator of this instance")
    expect(siteContactEmail()).toBe("hello@localhost")
    vi.stubEnv("APP_URL", "https://cloud.example.com")
    expect(siteContactEmail()).toBe("hello@cloud.example.com")
    vi.stubEnv("SITE_OPERATOR", "Acme Lda")
    vi.stubEnv("SITE_CONTACT_EMAIL", "privacy@example.com")
    expect(siteOperator()).toBe("Acme Lda")
    expect(siteContactEmail()).toBe("privacy@example.com")
  })
})

describe("proxy and the public pages", () => {
  const go = (path: string) => proxy(new NextRequest(`http://localhost:3000${path}`))
  it("without the flag, visitors without a session go to /login", async () => {
    const res = await go("/pricing")
    expect(res.headers.get("location")).toBe("http://localhost:3000/login?callbackUrl=%2Fpricing")
  })
  it("with the flag, public pages pass and the app stays closed", async () => {
    vi.stubEnv("FEATURE_PUBLIC_SITE", "true")
    for (const p of ["/", "/pricing", "/privacy", "/terms"]) expect((await go(p)).headers.get("location")).toBeNull()
    expect((await go("/today")).headers.get("location")).toContain("/login")
  })
})

describe("/ (HOME-01 with the landing)", () => {
  it("redirects to /today when the public site is off", async () => {
    await expect(Home()).rejects.toThrow("REDIRECT /today")
  })
  it("redirects a signed-in user to /today even with the public site on", async () => {
    vi.stubEnv("FEATURE_PUBLIC_SITE", "true")
    session = { user: { id: "u1" } }
    await expect(Home()).rejects.toThrow("REDIRECT /today")
  })
  it("shows the landing to a visitor when the public site is on", async () => {
    vi.stubEnv("FEATURE_PUBLIC_SITE", "true")
    render(await Home())
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/start in a conversation/i)
    expect(screen.getByRole("link", { name: "View on GitHub" }).getAttribute("href")).toBe("https://github.com/Draxo-io/kogno")
  })
  it("offers no plans, waitlist or legal pages until FEATURE_CLOUD_PLANS is on", async () => {
    vi.stubEnv("FEATURE_CLOUD_PLANS", "true")
    expect(cloudPlansEnabled()).toBe(false) // needs the public site too
    vi.stubEnv("FEATURE_CLOUD_PLANS", "")
    vi.stubEnv("FEATURE_PUBLIC_SITE", "true")
    render(await Home())
    expect(screen.queryByText(/pricing|waitlist|privacy/i)).toBeNull()
    cleanup()
    vi.stubEnv("FEATURE_CLOUD_PLANS", "true")
    render(await Home())
    expect(screen.getAllByRole("link", { name: "Pricing" }).length).toBeGreaterThan(0)
    expect(screen.getByRole("heading", { name: "Join the waitlist" })).toBeTruthy()
  })
  it("search engines get the landing only, and only when the site is public", () => {
    vi.stubEnv("APP_URL", "https://kogno.example.com")
    expect(robots().rules).toEqual({ userAgent: "*", disallow: "/" })
    expect(sitemap()).toEqual([])
    expect(generateMetadata()).toEqual({})
    vi.stubEnv("FEATURE_PUBLIC_SITE", "true")
    expect(robots().sitemap).toBe("https://kogno.example.com/sitemap.xml")
    expect(sitemap()).toEqual([{ url: "https://kogno.example.com/" }])
    expect(generateMetadata().title).toMatch(/open source second brain/)
    const guarded = new RegExp(`^${config.matcher[0]}$`)
    for (const p of ["/robots.txt", "/sitemap.xml", "/screenshots/today.png"]) expect(guarded.test(p)).toBe(false)
    expect(guarded.test("/today")).toBe(true)
  })
})

describe("waitlist form on the landing (L10)", () => {
  beforeEach(() => { vi.stubEnv("FEATURE_PUBLIC_SITE", "true"); vi.stubEnv("FEATURE_CLOUD_PLANS", "true") })
  it("asks for an email, an optional use case, and hides the honeypot", async () => {
    render(await Home({ searchParams: Promise.resolve({}) }))
    expect(screen.getByLabelText("Email").getAttribute("type")).toBe("email")
    expect(screen.getByLabelText(/What would you use it for/)).toBeTruthy()
    expect(screen.getByLabelText("Website").closest("[aria-hidden]")).toBeTruthy()
  })
  it("thanks the visitor after joining and flags a bad address", async () => {
    render(await Home({ searchParams: Promise.resolve({ waitlist: "joined" }) }))
    expect(screen.getByRole("status").textContent).toMatch(/on the list/)
    expect(screen.queryByLabelText("Email")).toBeNull()
    cleanup()
    render(await Home({ searchParams: Promise.resolve({ waitlist: "invalid" }) }))
    expect(screen.getByRole("alert").textContent).toMatch(/doesn.t look right/)
  })
})

describe("pricing, privacy and terms", () => {
  it("404 when the plans are off, even with the public site on", () => {
    expect(() => PublicLayout({ children: null })).toThrow("NOT_FOUND")
    vi.stubEnv("FEATURE_PUBLIC_SITE", "1")
    expect(() => PublicLayout({ children: null })).toThrow("NOT_FOUND")
    vi.stubEnv("FEATURE_CLOUD_PLANS", "1")
    expect(PublicLayout({ children: "ok" })).toBe("ok")
  })
  it("pricing shows the three plans with the beta prices", () => {
    render(<PricingPage />)
    for (const name of ["Self-hosted", "Cloud Free", "Cloud Pro"]) expect(screen.getByRole("heading", { name })).toBeTruthy()
    expect(screen.getByText("€9")).toBeTruthy()
    expect(screen.getByText(/€90 a year/)).toBeTruthy()
  })
  it("legal pages are marked as drafts and name the configured operator", () => {
    vi.stubEnv("SITE_OPERATOR", "Acme Lda")
    vi.stubEnv("SITE_CONTACT_EMAIL", "privacy@example.com")
    render(<PrivacyPage />)
    expect(screen.getByRole("note").textContent).toMatch(/draft/i)
    expect(document.body.textContent).toContain("run by Acme Lda")
    expect(document.body.textContent).toContain("privacy@example.com")
    cleanup()
    render(<TermsPage />)
    expect(document.body.textContent).toContain("run by Acme Lda")
  })
})
