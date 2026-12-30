/**
 * The one read path for a note's body (NOT-20).
 *
 * `bodyMd` (Markdown) is canonical. `body` (legacy TipTap JSON) is kept only
 * as a backup until v2 is stable; until `scripts/migrate-notes-markdown.ts`
 * has run, notes that only have `body` are converted on the fly here, with
 * the same extensions and serializer as the editor (`markdown-extensions.ts`).
 * Every reader (editor, notes list, embeddings, export, search) goes through
 * `noteMarkdown()` — do not read `note.body` anywhere else.
 */

import { Editor, type JSONContent } from "@tiptap/core"
import type { Schema } from "@tiptap/pm/model"
import { noteExtensions } from "./markdown-extensions"

export interface NoteBodyFields {
  body?: unknown
  bodyMd?: string | null
}

/** True when the note already has a canonical Markdown body. */
export function hasMarkdown(note: NoteBodyFields): boolean {
  return typeof note.bodyMd === "string" && note.bodyMd.trim() !== ""
}

/** Parses a stored legacy body (Json column, sometimes a JSON string) into a TipTap doc. */
export function legacyDoc(body: unknown): JSONContent | null {
  let value = body
  if (typeof value === "string") {
    try {
      value = JSON.parse(value)
    } catch {
      return null
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const doc = value as JSONContent
  if (doc.type !== "doc") return null
  return doc
}

export interface ConversionResult {
  markdown: string
  /** Node / mark types the editor schema does not know (unwrapped or dropped). */
  unknownTypes: string[]
}

// ── headless serializer ────────────────────────────────────────────────────

type MarkdownEditor = Editor & { storage: { markdown: { serializer: { serialize(n: unknown): string } } } }

let shared: MarkdownEditor | null = null
function headlessEditor(knownPersonIds?: Set<string> | null): MarkdownEditor {
  if (!knownPersonIds && shared) return shared
  const editor = new Editor({
    element: null,
    extensions: noteExtensions({ knownPersonIds: knownPersonIds ?? null }),
    // JSON, not a string: a string would go through the DOM-based Markdown parser.
    content: { type: "doc", content: [{ type: "paragraph" }] },
  }) as MarkdownEditor
  if (!knownPersonIds) shared = editor
  return editor
}

/** Unwraps unknown nodes (keeping their text) and drops unknown marks / attrs-less junk. */
function sanitize(node: JSONContent, schema: Schema, unknown: Set<string>): JSONContent[] {
  if (!node || typeof node !== "object") return []
  if (node.type === "text") {
    if (typeof node.text !== "string" || node.text === "") return []
    const marks = (node.marks ?? []).filter((m) => {
      if (m && typeof m.type === "string" && schema.marks[m.type]) return true
      unknown.add(`mark:${m?.type}`)
      return false
    })
    return [{ ...node, marks: marks.length ? marks : undefined }]
  }
  const children = (node.content ?? []).flatMap((c) => sanitize(c, schema, unknown))
  if (!node.type || !schema.nodes[node.type]) {
    unknown.add(`node:${node.type}`)
    if (children.length) return children
    return typeof node.text === "string" && node.text ? [{ type: "text", text: node.text }] : []
  }
  return [{ ...node, content: node.content ? children : undefined }]
}

/** Wraps stray inline nodes of a block container in paragraphs so the doc is valid. */
function wrapInline(nodes: JSONContent[], schema: Schema): JSONContent[] {
  const out: JSONContent[] = []
  let run: JSONContent[] = []
  const flush = () => {
    if (run.length) out.push({ type: "paragraph", content: run })
    run = []
  }
  for (const n of nodes) {
    const type = schema.nodes[n.type ?? ""]
    if (type?.isInline) run.push(n)
    else {
      flush()
      out.push(n)
    }
  }
  flush()
  return out
}

/** Converts a legacy TipTap JSON document to the editor's Markdown. */
export function convertTiptapJson(body: unknown, opts: { knownPersonIds?: Set<string> | null } = {}): ConversionResult {
  const doc = legacyDoc(body)
  if (!doc) return { markdown: "", unknownTypes: [] }
  const editor = headlessEditor(opts.knownPersonIds)
  const schema = editor.schema
  const unknown = new Set<string>()
  const content = wrapInline((doc.content ?? []).flatMap((c) => sanitize(c, schema, unknown)), schema)
  const clean: JSONContent = { type: "doc", content: content.length ? content : [{ type: "paragraph" }] }
  let pmDoc
  try {
    pmDoc = schema.nodeFromJSON(clean)
  } catch {
    unknown.add("invalid-structure")
    return { markdown: "", unknownTypes: [...unknown] }
  }
  const markdown = editor.storage.markdown.serializer.serialize(pmDoc).trim()
  return { markdown, unknownTypes: [...unknown] }
}

const cache = new WeakMap<object, string>()

/**
 * A note's body as Markdown: `bodyMd`, or — only for notes the NOT-20
 * migration has not reached yet — the legacy JSON converted on the fly.
 */
export function noteMarkdown(note: NoteBodyFields): string {
  if (hasMarkdown(note)) return note.bodyMd as string
  const body = note.body
  if (!body) return ""
  if (typeof body === "object") {
    const hit = cache.get(body)
    if (hit !== undefined) return hit
  }
  let md = ""
  try {
    md = convertTiptapJson(body).markdown
  } catch {
    md = ""
  }
  if (typeof body === "object") cache.set(body, md)
  return md
}
