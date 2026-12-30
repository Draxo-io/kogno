import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import { isLegacySessionToken, sessionCookieName, signSessionToken } from "../legacy-session"

describe("Auth.js session cookie bridge", () => {
  it("signs a token the way better-call verifies it", async () => {
    const token = "6f1c1e2a-3b4c-4d5e-8f90-a1b2c3d4e5f6" // gitleaks:allow (fictional test value)
    const secret = "x".repeat(32)
    const value = await signSessionToken(token, secret)
    const dot = value.lastIndexOf(".")
    expect(value.slice(0, dot)).toBe(token)
    const sig = value.slice(dot + 1)
    // better-call's getSignedCookie rejects anything but a 44-char base64 HMAC-SHA256.
    expect(sig).toHaveLength(44)
    expect(sig).toBe(createHmac("sha256", secret).update(token).digest("base64"))
  })

  it("only bridges Auth.js UUID tokens", () => {
    expect(isLegacySessionToken("6f1c1e2a-3b4c-4d5e-8f90-a1b2c3d4e5f6")).toBe(true)
    expect(isLegacySessionToken("abcDEF0123456789abcDEF0123456789")).toBe(false)
    expect(isLegacySessionToken("")).toBe(false)
    expect(isLegacySessionToken(undefined)).toBe(false)
  })

  it("uses the __Secure- cookie name on https, like Better Auth", () => {
    expect(sessionCookieName("https://kogno.app")).toBe("__Secure-better-auth.session_token")
    expect(sessionCookieName("http://localhost:3000")).toBe("better-auth.session_token")
  })
})
