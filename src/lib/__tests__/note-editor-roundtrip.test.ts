// @vitest-environment happy-dom
/**
 * The Markdown the migration writes must survive the editor: parse it with the
 * editor's extensions (DOM-based tiptap-markdown parser) and serialize it back.
 */
import { describe, expect, it } from "vitest"
import { Editor } from "@tiptap/core"
import { noteExtensions } from "../markdown-extensions"

function roundTrip(markdown: string): { md: string; json: unknown } {
  const editor = new Editor({ element: null, extensions: noteExtensions(), content: markdown })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const md = (editor.storage as any).markdown.getMarkdown() as string
  const json = editor.getJSON()
  editor.destroy()
  return { md, json }
}

const SAMPLES = [
  "# Title\n\n### Sub",
  "**b** *i* ++u++ ~~s~~ ==h==",
  "- one\n  - one.a\n- two\n  1. two.1\n\n1. first\n2. second",
  "- [ ] todo\n- [x] done\n  - [ ] sub",
  "Met @[Bruno](person:p1) and @Rui",
  "above\n\n---\n\nbelow",
  "line 1\\\nline 2",
  "see [Kogno](https://kogno.app)",
  "\\# not a heading",
  "> quoted\n\n```\nconst a = 1\n```\n\n`x`",
]

describe("editor round-trip of migrated Markdown", () => {
  for (const sample of SAMPLES) {
    it(JSON.stringify(sample), () => {
      expect(roundTrip(sample).md).toBe(sample)
    })
  }

  it("parses a mention into a mention node", () => {
    const { json } = roundTrip("Met @[Bruno](person:p1)")
    expect(JSON.stringify(json)).toContain('"type":"mention","attrs":{"id":"p1","label":"Bruno"}')
  })

  it("parses highlight, underline and task items into their nodes", () => {
    const s = JSON.stringify(roundTrip("==h== ++u++\n\n- [x] done").json)
    expect(s).toContain('"type":"highlight"')
    expect(s).toContain('"type":"underline"')
    expect(s).toContain('"type":"taskItem","attrs":{"checked":true}')
  })
})
