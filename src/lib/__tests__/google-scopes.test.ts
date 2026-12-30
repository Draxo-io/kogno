import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import {
  GOOGLE_FEATURE_SCOPES,
  GOOGLE_LOGIN_SCOPES,
  hasFeatureScopes,
  isGoogleFeature,
  missingScopes,
  parseScopes,
  scopesForFeature,
} from "../google-scopes"
import { hasScope } from "../google-token"

const G = "https://www.googleapis.com/auth/"

describe("Google scopes per feature", () => {
  it("signs in with identity scopes only", () => {
    expect([...GOOGLE_LOGIN_SCOPES].sort()).toEqual(["email", "openid", "profile"])
    for (const scopes of Object.values(GOOGLE_FEATURE_SCOPES)) {
      for (const s of scopes) expect(GOOGLE_LOGIN_SCOPES).not.toContain(s)
    }
  })

  it("maps each integration to its scopes", () => {
    expect(scopesForFeature("calendar")).toEqual([`${G}calendar.readonly`])
    expect(scopesForFeature("calendarWrite")).toEqual([`${G}calendar.events`])
    expect(scopesForFeature("contacts")).toEqual([`${G}contacts.readonly`, `${G}contacts.other.readonly`])
    expect(scopesForFeature("contactsWrite")).toEqual([`${G}contacts`])
    expect(scopesForFeature("drive")).toEqual([`${G}drive.readonly`, `${G}drive.file`])
  })

  it("keeps contact writes separate from contact reads", () => {
    expect(scopesForFeature("contacts")).not.toContain(`${G}contacts`)
  })

  it("validates feature names", () => {
    expect(isGoogleFeature("calendar")).toBe(true)
    expect(isGoogleFeature("contactsWrite")).toBe(true)
    expect(isGoogleFeature("gmail")).toBe(false)
    expect(isGoogleFeature("toString")).toBe(false)
    expect(isGoogleFeature(undefined)).toBe(false)
  })

  it("reads Better Auth (comma) and Auth.js (space) scope lists", () => {
    const authjs = `openid profile email ${G}calendar.readonly`
    const betterAuth = `openid,profile,email,${G}calendar.readonly`
    expect(parseScopes(authjs)).toEqual(parseScopes(betterAuth))
    expect(parseScopes(null)).toEqual([])
    expect(hasScope(authjs, `${G}calendar.readonly`)).toBe(true)
    expect(hasScope(betterAuth, `${G}calendar.readonly`)).toBe(true)
    // A merge of an Auth.js row by Better Auth before normalisation.
    expect(hasScope(`openid email ${G}drive.file,${G}calendar.readonly`, `${G}drive.file`)).toBe(true)
  })

  it("reports what a feature still needs", () => {
    const granted = `openid,email,profile,${G}contacts.readonly`
    expect(missingScopes("contacts", granted)).toEqual([`${G}contacts.other.readonly`])
    expect(missingScopes("calendar", granted)).toEqual([`${G}calendar.readonly`])
    expect(hasFeatureScopes("contacts", `${granted},${G}contacts.other.readonly`)).toBe(true)
    expect(hasFeatureScopes("calendar", null)).toBe(false)
  })

  it("does not take contacts write as granted from contacts.readonly", () => {
    expect(hasFeatureScopes("contactsWrite", `${G}contacts.readonly ${G}contacts.other.readonly`)).toBe(false)
  })
})
