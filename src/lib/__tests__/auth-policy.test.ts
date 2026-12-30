import { describe, expect, it } from "vitest"
import { isEmailAllowed, parseAllowedEmails, safeReturnPath } from "../auth-policy"

describe("safeReturnPath", () => {
  it("keeps same-origin paths only", () => {
    expect(safeReturnPath("/oauth/consent?request=1")).toBe("/oauth/consent?request=1")
    expect(safeReturnPath("https://evil.example")).toBe("/today")
    expect(safeReturnPath("//evil.example")).toBe("/today")
    expect(safeReturnPath("/\\evil.example")).toBe("/today")
    expect(safeReturnPath(undefined, "/notes")).toBe("/notes")
  })

  it("refuses control characters, backslashes and cross-origin tricks", () => {
    expect(safeReturnPath("/\t/evil.com")).toBe("/today")
    expect(safeReturnPath("/\n/evil.com")).toBe("/today")
    expect(safeReturnPath("/\r\n/evil.com")).toBe("/today")
    expect(safeReturnPath("//evil.com")).toBe("/today")
    expect(safeReturnPath("/\\evil.com")).toBe("/today")
    expect(safeReturnPath("/foo\\bar")).toBe("/today")
    expect(safeReturnPath("/\u0000/evil.com")).toBe("/today")
    expect(safeReturnPath("javascript:alert(1)")).toBe("/today")
    expect(safeReturnPath("")).toBe("/today")
  })

  it("keeps query and hash of a same-origin path", () => {
    expect(safeReturnPath("/notes/1?x=1#top")).toBe("/notes/1?x=1#top")
    expect(safeReturnPath("/tasks/../notes")).toBe("/notes")
  })
})

describe("ALLOWED_EMAILS gate", () => {
  it("is open when ALLOWED_EMAILS is unset or blank", () => {
    expect(isEmailAllowed("anyone@example.com", undefined)).toBe(true)
    expect(isEmailAllowed("anyone@example.com", "")).toBe(true)
    expect(isEmailAllowed("anyone@example.com", " , ,")).toBe(true)
  })

  it("admits only listed emails, case- and whitespace-insensitive", () => {
    const list = " Owner@Example.com , other@example.com "
    expect(isEmailAllowed("owner@example.com", list)).toBe(true)
    expect(isEmailAllowed("OWNER@EXAMPLE.COM ", list)).toBe(true)
    expect(isEmailAllowed("other@example.com", list)).toBe(true)
    expect(isEmailAllowed("stranger@example.com", list)).toBe(false)
  })

  it("refuses a missing email when the list is set", () => {
    expect(isEmailAllowed(null, "owner@example.com")).toBe(false)
    expect(isEmailAllowed(undefined, "owner@example.com")).toBe(false)
    expect(isEmailAllowed("", "owner@example.com")).toBe(false)
  })

  it("does not match on substrings", () => {
    expect(isEmailAllowed("wner@example.com", "owner@example.com")).toBe(false)
    expect(isEmailAllowed("owner@example.com.evil", "owner@example.com")).toBe(false)
  })

  it("parses the list", () => {
    expect(parseAllowedEmails("A@x.com,b@y.com,,")).toEqual(["a@x.com", "b@y.com"])
  })
})
