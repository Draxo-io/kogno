/**
 * mindmap.ts
 * NOT-19: the mind map is another view of the note's Markdown, not a format of
 * its own. The note stays `bodyMd`; the map shows it as a tree and writes the
 * tree back as Markdown.
 *
 *   root               the note title (not written back: the title has its own field)
 *   # / ## headings    branches, nested by level
 *   - list items       branches under the heading (or item) they belong to;
 *                      ordered ("1.") and task ("- [ ]") items keep their marker
 *   paragraphs         the node's `note` (paragraphs after a heading → the
 *                      heading; indented under an item → the item; before
 *                      anything → the root). Code blocks, quotes, rules too.
 *
 * Canonical Markdown (2-space indents, "- " bullets, a blank line around
 * blocks) survives md → tree → md unchanged; anything else is normalised to
 * it once. Nodes created in the map have no metadata and become list items.
 *
 * Pure module (the Mind Elixir node shape, no import of the library).
 */

export type NodeMeta =
  | { kind: "root" }
  | { kind: "heading"; level: number }
  | { kind: "item"; ordered?: boolean; task?: " " | "x" }

export interface MapNode {
  id: string
  topic: string
  children?: MapNode[]
  note?: string
  metadata?: NodeMeta | Record<string, unknown>
  expanded?: boolean
  // Mind Elixir adds `parent` and styling at runtime; they are ignored here.
  [key: string]: unknown
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/
const FENCE = /^\s*(```|~~~)/

function makeIds() {
  let n = 0
  return () => `n${++n}`
}

function appendNote(node: MapNode, paragraph: string[]) {
  if (paragraph.length === 0) return
  const text = paragraph.join("\n")
  node.note = node.note ? `${node.note}\n\n${text}` : text
}

const metaOf = (n: MapNode): NodeMeta | undefined => {
  const m = n.metadata as { kind?: string } | undefined
  return m && (m.kind === "root" || m.kind === "heading" || m.kind === "item") ? (m as NodeMeta) : undefined
}

/** Markdown → Mind Elixir tree, rooted at the note title. */
export function markdownToTree(markdown: string, title = "Note"): MapNode {
  const nextId = makeIds()
  const root: MapNode = { id: nextId(), topic: title || "Note", children: [], metadata: { kind: "root" } }
  const headings: { level: number; node: MapNode }[] = [{ level: 0, node: root }]
  let items: { indent: number; depth: number; node: MapNode }[] = []
  let para: string[] = []
  let paraOwner: MapNode = root
  let inFence = false

  const container = () => headings[headings.length - 1].node
  const flush = () => {
    appendNote(paraOwner, para)
    para = []
  }

  const lines = (markdown ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "  ").split("\n")
  for (const line of lines) {
    if (inFence) {
      para.push(line.replace(/^ {0,8}/, (s) => s.slice(Math.min(s.length, contIndent(paraOwner, items)))))
      if (FENCE.test(line)) inFence = false
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    const h = line.match(HEADING)
    if (h && !line.startsWith(" ")) {
      flush()
      const level = h[1].length
      while (headings.length > 1 && headings[headings.length - 1].level >= level) headings.pop()
      const node: MapNode = { id: nextId(), topic: h[2], children: [], metadata: { kind: "heading", level } }
      container().children!.push(node)
      headings.push({ level, node })
      items = []
      paraOwner = node
      continue
    }
    const it = line.match(ITEM)
    if (it) {
      flush()
      const indent = it[1].length
      while (items.length > 0 && items[items.length - 1].indent >= indent) items.pop()
      const parent = items.length > 0 ? items[items.length - 1].node : container()
      const ordered = /\d/.test(it[2])
      const task = it[3] ? ((it[3].toLowerCase() === "x" ? "x" : " ") as " " | "x") : undefined
      const meta: NodeMeta = { kind: "item", ...(ordered && { ordered }), ...(task && { task }) }
      const node: MapNode = { id: nextId(), topic: it[4], children: [], metadata: meta }
      parent.children!.push(node)
      items.push({ indent, depth: items.length, node })
      paraOwner = node
      continue
    }
    // A paragraph line: indented under the last item → that item; otherwise
    // the list is over and it belongs to the section.
    const indent = line.length - line.trimStart().length
    if (items.length > 0 && indent >= 2) {
      if (paraOwner !== items[items.length - 1].node) {
        flush()
        paraOwner = items[items.length - 1].node
      }
    } else if (items.length > 0 || paraOwner !== container()) {
      flush()
      items = []
      paraOwner = container()
    }
    const owner = paraOwner
    const strip = metaOf(owner)?.kind === "item" ? contIndent(owner, items) : 0
    para.push(line.slice(Math.min(strip, indent)).trimEnd())
    if (FENCE.test(line)) inFence = true
  }
  flush()
  return root
}

/** How far a continuation line under an item is indented in canonical Markdown. */
function contIndent(owner: MapNode, items: { depth: number; node: MapNode }[]): number {
  const entry = items.find((i) => i.node === owner)
  return entry ? (entry.depth + 1) * 2 : 0
}

function noteLines(note: string | undefined, indent: string): string[] {
  if (!note?.trim()) return []
  return note.split("\n").map((l) => (l.trim() ? indent + l : ""))
}

function writeItems(nodes: MapNode[], depth: number, out: string[]) {
  let n = 0
  for (const node of nodes) {
    const meta = metaOf(node)
    const item = meta?.kind === "item" ? meta : undefined
    const pad = "  ".repeat(depth)
    n = item?.ordered ? n + 1 : 0
    const marker = item?.ordered ? `${n}. ` : "- "
    const task = item?.task ? `[${item.task}] ` : ""
    out.push(`${pad}${marker}${task}${node.topic}`)
    out.push(...noteLines(node.note, "  ".repeat(depth + 1)))
    if (node.children?.length) writeItems(node.children, depth + 1, out)
  }
}

const isHeading = (n: MapNode) => metaOf(n)?.kind === "heading"

function writeSection(node: MapNode, level: number, out: string[]) {
  const block = (lines: string[]) => {
    if (lines.length === 0) return
    if (out.length > 0) out.push("")
    out.push(...lines)
  }
  if (level > 0) block([`${"#".repeat(level)} ${node.topic}`])
  block(noteLines(node.note, ""))
  const children = node.children ?? []
  const list: string[] = []
  writeItems(children.filter((c) => !isHeading(c)), 0, list)
  block(list)
  for (const child of children.filter(isHeading)) {
    const own = (metaOf(child) as { level: number }).level
    writeSection(child, Math.min(6, Math.max(own, level + 1)), out)
  }
}

/** Mind Elixir tree → Markdown. The root's topic (the note title) is not written. */
export function treeToMarkdown(root: MapNode): string {
  const out: string[] = []
  writeSection(root, 0, out)
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim()
}

export function countNodes(node: MapNode): number {
  return 1 + (node.children ?? []).reduce((a, c) => a + countNodes(c), 0)
}
