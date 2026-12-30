import { describe, expect, it, vi } from "vitest"
import { noteDictationTarget, routeDictation } from "@/lib/dictation"

describe("noteDictationTarget (VOZ-03)", () => {
  it("dictates into the body of an editable note, in both text views", () => {
    expect(noteDictationTarget({ view: "text", editable: true })).toBe("body")
    expect(noteDictationTarget({ view: "markdown", editable: true })).toBe("body")
  })

  it("dictates into a comment when the note is protected", () => {
    expect(noteDictationTarget({ view: "text", editable: false })).toBe("comment")
    expect(noteDictationTarget({ view: "markdown", editable: false })).toBe("comment")
  })

  it("offers no mic in the Map view — there is no text cursor", () => {
    expect(noteDictationTarget({ view: "map", editable: true })).toBe(null)
    expect(noteDictationTarget({ view: "map", editable: false })).toBe(null)
  })
})

describe("routeDictation (VOZ-03)", () => {
  const handlers = () => ({ body: vi.fn(), comment: vi.fn(), focusComment: vi.fn() })

  it("sends the text to the body when the note is editable", () => {
    const h = handlers()
    expect(routeDictation("Ship it on Friday", "body", h)).toBe("body")
    expect(h.body).toHaveBeenCalledWith("Ship it on Friday")
    expect(h.comment).not.toHaveBeenCalled()
    expect(h.focusComment).not.toHaveBeenCalled()
  })

  it("sends the text to the comment box of a protected note, focusing it first", () => {
    const h = handlers()
    expect(routeDictation("Follow up with Ana", "comment", h)).toBe("comment")
    expect(h.comment).toHaveBeenCalledWith("Follow up with Ana")
    expect(h.focusComment).toHaveBeenCalledTimes(1)
    // The protected body is never touched.
    expect(h.body).not.toHaveBeenCalled()
  })

  it("never submits: filling the comment is all it does", () => {
    const h = handlers()
    const submit = vi.fn()
    routeDictation("A note for later", "comment", h)
    expect(submit).not.toHaveBeenCalled()
    expect(h.comment).toHaveBeenCalledTimes(1)
  })

  it("does nothing in the Map view, or with an empty transcript", () => {
    const h = handlers()
    expect(routeDictation("anything", null, h)).toBe(null)
    expect(routeDictation("   ", "body", h)).toBe(null)
    expect(routeDictation("   ", "comment", h)).toBe(null)
    expect(h.body).not.toHaveBeenCalled()
    expect(h.comment).not.toHaveBeenCalled()
    expect(h.focusComment).not.toHaveBeenCalled()
  })

  it("works without a focusComment handler", () => {
    const body = vi.fn()
    const comment = vi.fn()
    expect(() => routeDictation("hello", "comment", { body, comment })).not.toThrow()
    expect(comment).toHaveBeenCalledWith("hello")
  })
})
