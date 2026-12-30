import { afterEach, describe, expect, it, vi } from "vitest"
import { isEmailEnabled, magicLinkMessage, mailFrom, sendMail } from "../mailer"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe("mailer configuration", () => {
  it("is off without SMTP_URL", () => {
    vi.stubEnv("SMTP_URL", "")
    expect(isEmailEnabled()).toBe(false)
    vi.stubEnv("SMTP_URL", "smtp://localhost:1025")
    expect(isEmailEnabled()).toBe(true)
  })

  it("defaults the sender to noreply@ the instance host", () => {
    vi.stubEnv("MAIL_FROM", "")
    vi.stubEnv("APP_URL", "https://kogno.example.com:8443/")
    expect(mailFrom()).toBe("Kogno <noreply@kogno.example.com>")
    vi.stubEnv("MAIL_FROM", "Notes <hello@example.org>")
    expect(mailFrom()).toBe("Notes <hello@example.org>")
  })

  it("prints the message instead of sending it with SMTP_URL=console", async () => {
    vi.stubEnv("SMTP_URL", "console")
    const log = vi.spyOn(console, "info").mockImplementation(() => {})
    await sendMail({ to: "a@example.com", subject: "Hi", text: "body", html: "<p>body</p>" })
    expect(log).toHaveBeenCalledWith(expect.stringContaining("a@example.com"))
  })

  it("refuses to send without SMTP_URL", async () => {
    vi.stubEnv("SMTP_URL", "")
    await expect(sendMail({ to: "a@example.com", subject: "s", text: "t", html: "h" })).rejects.toThrow(/SMTP_URL/)
  })
})

describe("magicLinkMessage", () => {
  it("carries the link in text and escaped in html", () => {
    vi.stubEnv("APP_URL", "https://kogno.example.com")
    const url = 'https://kogno.example.com/api/auth/magic-link/verify?token=abc&callbackURL=%2F"x'
    const m = magicLinkMessage("a@example.com", url, 15)
    expect(m.to).toBe("a@example.com")
    expect(m.text).toContain(url)
    expect(m.text).toContain("15 minutes")
    expect(m.html).toContain("token=abc&#38;callbackURL")
    expect(m.html).not.toContain('"x')
  })
})
