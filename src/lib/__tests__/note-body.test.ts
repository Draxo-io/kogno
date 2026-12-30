import { describe, expect, it } from "vitest"
import { convertTiptapJson, hasMarkdown, noteMarkdown } from "../note-body"
import { compareConversion, markdownPlainText } from "../note-markdown-check"

type J = Record<string, unknown>
const doc = (...content: J[]): J => ({ type: "doc", content })
const p = (...content: J[]): J => ({ type: "paragraph", content })
const t = (text: string, ...marks: string[]): J => ({ type: "text", text, ...(marks.length && { marks: marks.map((type) => ({ type })) }) })
const li = (...content: J[]): J => ({ type: "listItem", content })
const task = (checked: boolean, ...content: J[]): J => ({ type: "taskItem", attrs: { checked }, content })

function md(body: J, known?: Set<string>) {
  const { markdown, unknownTypes } = convertTiptapJson(body, { knownPersonIds: known })
  const loss = compareConversion(body, markdown)
  return { markdown, unknownTypes, loss }
}

/** Every fixture must convert without losing visible text. */
function lossless(body: J, known?: Set<string>) {
  const r = md(body, known)
  expect(r.loss.missingWords).toEqual([])
  expect(r.loss.identical).toBe(true)
  return r.markdown
}

describe("convertTiptapJson — fixtures for every node type", () => {
  it("paragraphs", () => {
    expect(lossless(doc(p(t("First line.")), p(t("Second line."))))).toBe("First line.\n\nSecond line.")
  })

  it("headings", () => {
    const body = doc(
      { type: "heading", attrs: { level: 1 }, content: [t("Title")] },
      { type: "heading", attrs: { level: 3 }, content: [t("Sub")] },
      p(t("text")),
    )
    expect(lossless(body)).toBe("# Title\n\n### Sub\n\ntext")
  })

  it("bold, italic, underline, strike, highlight", () => {
    const body = doc(p(t("b", "bold"), t(" "), t("i", "italic"), t(" "), t("u", "underline"), t(" "), t("s", "strike"), t(" "), t("h", "highlight")))
    expect(lossless(body)).toBe("**b** *i* ++u++ ~~s~~ ==h==")
  })

  it("combined marks", () => {
    expect(lossless(doc(p(t("both", "bold", "italic"))))).toBe("***both***")
  })

  it("bullet and ordered lists with nesting", () => {
    const body = doc(
      {
        type: "bulletList",
        content: [
          li(p(t("one")), { type: "bulletList", content: [li(p(t("one.a"))), li(p(t("one.b")))] }),
          li(p(t("two")), { type: "orderedList", content: [li(p(t("two.1")))] }),
        ],
      },
      { type: "orderedList", attrs: { start: 1 }, content: [li(p(t("first"))), li(p(t("second")))] },
    )
    expect(lossless(body)).toBe("- one\n  - one.a\n  - one.b\n- two\n  1. two.1\n\n1. first\n2. second")
  })

  it("task lists, checked and unchecked, nested", () => {
    const body = doc({
      type: "taskList",
      content: [task(false, p(t("todo"))), task(true, p(t("done")), { type: "taskList", content: [task(false, p(t("sub")))] })],
    })
    expect(lossless(body)).toBe("- [ ] todo\n- [x] done\n  - [ ] sub")
  })

  it("mentions: known id → @[Name](person:ID); unknown/missing id → plain @Name", () => {
    const body = doc(
      p(t("Met "), { type: "mention", attrs: { id: "p1", label: "Bruno" } }, t(" and "), { type: "mention", attrs: { id: "gone", label: "Ana" } }, t(" and "), { type: "mention", attrs: { label: "Rui" } }),
    )
    expect(lossless(body, new Set(["p1"]))).toBe("Met @[Bruno](person:p1) and @Ana and @Rui")
    // Without a person list every id is kept
    expect(lossless(body)).toBe("Met @[Bruno](person:p1) and @[Ana](person:gone) and @Rui")
  })

  it("horizontal rules", () => {
    expect(lossless(doc(p(t("above")), { type: "horizontalRule" }, p(t("below"))))).toBe("above\n\n---\n\nbelow")
  })

  it("hard breaks", () => {
    expect(lossless(doc(p(t("line 1"), { type: "hardBreak" }, t("line 2"))))).toBe("line 1\\\nline 2")
  })

  it("links", () => {
    const body = doc(p(t("see "), { type: "text", text: "Kogno", marks: [{ type: "link", attrs: { href: "https://kogno.app" } }] }))
    expect(lossless(body)).toBe("see [Kogno](https://kogno.app)")
  })

  it("escapes Markdown syntax in plain text", () => {
    const body = doc(p(t("# not a heading")), p(t("2*3*4 and _x_ and [y]")), p(t("- not a list")))
    const out = lossless(body)
    expect(out).toContain("\\# not a heading")
    expect(markdownPlainText(out)).toBe("# not a heading 2*3*4 and _x_ and [y] - not a list")
  })

  it("blockquote and code are kept", () => {
    const body = doc({ type: "blockquote", content: [p(t("quoted"))] }, { type: "codeBlock", content: [t("const a = 1")] }, p(t("x", "code")))
    expect(lossless(body)).toBe("> quoted\n\n```\nconst a = 1\n```\n\n`x`")
  })

  it("unknown nodes are unwrapped (text kept) and reported; unknown marks dropped", () => {
    const body = doc({ type: "callout", content: [p(t("inside", "sparkle"))] }, { type: "image", attrs: { src: "x.png" } })
    const r = md(body)
    expect(r.markdown).toBe("inside")
    expect(r.unknownTypes.sort()).toEqual(["mark:sparkle", "node:callout", "node:image"])
    expect(r.loss.missingWords).toEqual([])
  })

  it("empty and invalid bodies", () => {
    expect(md(doc(p())).markdown).toBe("")
    expect(convertTiptapJson(null).markdown).toBe("")
    expect(convertTiptapJson("not json").markdown).toBe("")
    expect(convertTiptapJson({ type: "paragraph" }).markdown).toBe("")
  })

  it("accepts a JSON string body", () => {
    expect(convertTiptapJson(JSON.stringify(doc(p(t("hi", "bold"))))).markdown).toBe("**hi**")
  })

  it("the loss check flags dropped text", () => {
    const r = compareConversion(doc(p(t("keep this"))), "keep")
    expect(r.identical).toBe(false)
    expect(r.missingWords).toEqual(["this"])
  })
})

describe("noteMarkdown", () => {
  const body = doc(p(t("legacy", "bold")))
  it("prefers bodyMd", () => {
    expect(noteMarkdown({ body, bodyMd: "canonical" })).toBe("canonical")
    expect(hasMarkdown({ bodyMd: "x" })).toBe(true)
  })
  it("falls back to converting body when bodyMd is null or blank", () => {
    expect(noteMarkdown({ body, bodyMd: null })).toBe("**legacy**")
    expect(noteMarkdown({ body, bodyMd: "  " })).toBe("**legacy**")
    expect(hasMarkdown({ bodyMd: "" })).toBe(false)
  })
  it("returns empty for a note with no body", () => {
    expect(noteMarkdown({ body: null, bodyMd: null })).toBe("")
  })
})
