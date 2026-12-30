/**
 * Loss check for the NOT-20 migration: compares the plain text of a legacy
 * TipTap JSON body with the plain text of the Markdown it was converted to
 * (Markdown parsed back with markdown-it, so escaping is checked too).
 * Formatting is not compared — only the words a reader would see.
 */

import MarkdownIt from "markdown-it"
import markPlugin from "markdown-it-mark"
import insPlugin from "markdown-it-ins"
import type Token from "markdown-it/lib/token.mjs"
import { legacyDoc } from "./note-body"

type JNode = { type?: string; text?: string; content?: JNode[]; attrs?: Record<string, unknown> }

function normalize(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

/** Visible text of a TipTap JSON document (mentions as `@Name`). */
export function tiptapPlainText(body: unknown): string {
  const doc = legacyDoc(body)
  if (!doc) return ""
  const parts: string[] = []
  const walk = (n: JNode) => {
    if (!n || typeof n !== "object") return
    if (n.type === "text" && typeof n.text === "string") {
      parts.push(n.text)
      return
    }
    if (n.type === "mention") {
      const label = String(n.attrs?.label ?? "").trim() || String(n.attrs?.id ?? "")
      parts.push(`@${label}`)
      return
    }
    if (n.type === "hardBreak") {
      parts.push(" ")
      return
    }
    for (const c of n.content ?? []) walk(c)
    // Block boundary
    parts.push(" ")
  }
  walk(doc as JNode)
  return normalize(parts.join(""))
}

const md = new MarkdownIt({ html: false }).use(markPlugin).use(insPlugin)

/** Visible text of the editor's Markdown (task boxes and syntax stripped). */
export function markdownPlainText(markdown: string): string {
  const tokens = md.parse(markdown ?? "", {})
  const parts: string[] = []
  let inListItem = false
  for (const t of tokens) {
    if (t.type === "list_item_open") inListItem = true
    if (t.type === "inline") {
      let first = true
      for (const c of (t.children ?? []) as Token[]) {
        if (c.type === "text" || c.type === "code_inline") {
          let text = c.content
          if (first && inListItem) text = text.replace(/^\[[ xX]\] ?/, "")
          parts.push(text)
        } else if (c.type === "softbreak" || c.type === "hardbreak") {
          parts.push(" ")
        }
        first = false
      }
      inListItem = false
      parts.push(" ")
    } else if (t.type === "fence" || t.type === "code_block") {
      parts.push(t.content, " ")
    }
  }
  return normalize(parts.join(""))
}

export interface LossReport {
  jsonText: string
  markdownText: string
  /** Plain texts are identical (after whitespace normalisation). */
  identical: boolean
  /** Words present in the JSON but missing from the Markdown (multiset difference). */
  missingWords: string[]
}

function words(s: string): string[] {
  return s.split(" ").filter(Boolean)
}

export function compareConversion(body: unknown, markdown: string): LossReport {
  const jsonText = tiptapPlainText(body)
  const markdownText = markdownPlainText(markdown)
  const counts = new Map<string, number>()
  for (const w of words(markdownText)) counts.set(w, (counts.get(w) ?? 0) + 1)
  const missingWords: string[] = []
  for (const w of words(jsonText)) {
    const n = counts.get(w) ?? 0
    if (n > 0) counts.set(w, n - 1)
    else missingWords.push(w)
  }
  return { jsonText, markdownText, identical: jsonText === markdownText, missingWords }
}
