/**
 * The TipTap extensions behind the note editor (NOT-20), shared by the editor
 * (`src/components/notes/note-editor.tsx`) and the server-side TipTap JSON →
 * Markdown conversion (`src/lib/note-body.ts`, `scripts/migrate-notes-markdown.ts`),
 * so a migrated note is written in exactly the Markdown the editor reads and
 * writes back.
 *
 * Markdown dialect (tiptap-markdown, html: false, plus):
 *   highlight  → ==text==            (markdown-it-mark)
 *   underline  → ++text++            (markdown-it-ins)
 *   mention    → @[Name](person:ID)  (a link with the person: scheme after "@")
 *   task lists → - [ ] / - [x]       (tiptap-markdown, markdown-it-task-lists)
 */

import { Extension, Node, mergeAttributes, type AnyExtension } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import Highlight from "@tiptap/extension-highlight"
import { Underline } from "@tiptap/extension-underline"
import { TaskList, TaskItem } from "@tiptap/extension-list"
import { Markdown } from "tiptap-markdown"
import markPlugin from "markdown-it-mark"
import insPlugin from "markdown-it-ins"
import type MarkdownIt from "markdown-it"

type MdState = {
  write(s: string): void
  esc(s: string, startOfLine?: boolean): string
}
type PmNode = { attrs: Record<string, unknown> }

/** tiptap-markdown runs parse.setup on every parse: install each plugin once per instance. */
const installed = new WeakMap<object, Set<string>>()
function installOnce(md: MarkdownIt, name: string, plugin: (md: MarkdownIt) => void) {
  const set = installed.get(md) ?? new Set<string>()
  if (set.has(name)) return
  set.add(name)
  installed.set(md, set)
  md.use(plugin)
}

const MarkdownHighlight = Highlight.extend({
  addStorage() {
    return {
      markdown: {
        serialize: { open: "==", close: "==", mixable: true, expelEnclosingWhitespace: true },
        parse: {
          setup(md: MarkdownIt) {
            installOnce(md, "mark", markPlugin)
          },
        },
      },
    }
  },
})

/** Underline has no Markdown syntax; `++text++` is markdown-it-ins' (and the editor's). */
function underlineStorage() {
  return {
    markdown: {
      serialize: { open: "++", close: "++", mixable: true, expelEnclosingWhitespace: true },
      parse: {
        setup(md: MarkdownIt) {
          installOnce(md, "ins", insPlugin)
        },
      },
    },
  }
}

const UnderlineWithMarkdown = Underline.extend({
  addStorage: underlineStorage,
  // markdown-it-ins renders ++text++ as <ins>
  parseHTML() {
    return [...(this.parent?.() ?? []), { tag: "ins" }]
  },
})

export interface MentionOptions {
  /** When set, mentions of ids outside it are written as a plain `@Name`. */
  knownPersonIds: Set<string> | null
}

export const PERSON_SCHEME = "person:"

/** A person mention: `@[Name](person:ID)` in Markdown. */
export const PersonMention = Node.create<MentionOptions>({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: false,

  addOptions() {
    return { knownPersonIds: null }
  },

  addAttributes() {
    return {
      id: { default: null, parseHTML: (el) => el.getAttribute("data-id") },
      label: { default: null, parseHTML: (el) => el.getAttribute("data-label") },
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-type="mention"]' }]
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(
        {
          "data-type": "mention",
          "data-id": node.attrs.id,
          "data-label": node.attrs.label,
          class: "mention rounded bg-[var(--accent)] px-1 font-medium",
        },
        HTMLAttributes,
      ),
      `@${node.attrs.label ?? node.attrs.id ?? ""}`,
    ]
  },

  renderText({ node }) {
    return `@${node.attrs.label ?? node.attrs.id ?? ""}`
  },

  addStorage() {
    return {
      markdown: {
        serialize(this: { options: MentionOptions }, state: MdState, node: PmNode) {
          const id = typeof node.attrs.id === "string" ? node.attrs.id : node.attrs.id != null ? String(node.attrs.id) : ""
          const label = String(node.attrs.label ?? "").trim() || id
          const known = id && (!this.options.knownPersonIds || this.options.knownPersonIds.has(id))
          if (known && label) {
            state.write(`@[${state.esc(label).replace(/[[\]]/g, "\\$&")}](${PERSON_SCHEME}${id})`)
          } else {
            state.write(`@${state.esc(label)}`)
          }
        },
        parse: {
          // markdown-it renders `@[Name](person:ID)` as "@" + <a href="person:ID">;
          // turn that pair back into a mention node.
          updateDOM(element: HTMLElement) {
            for (const a of Array.from(element.querySelectorAll(`a[href^="${PERSON_SCHEME}"]`))) {
              const prev = a.previousSibling
              if (!prev || prev.nodeType !== 3 || !prev.textContent?.endsWith("@")) continue
              prev.textContent = prev.textContent.slice(0, -1)
              const span = element.ownerDocument.createElement("span")
              span.setAttribute("data-type", "mention")
              span.setAttribute("data-id", (a.getAttribute("href") ?? "").slice(PERSON_SCHEME.length))
              span.setAttribute("data-label", a.textContent ?? "")
              span.textContent = `@${a.textContent ?? ""}`
              a.replaceWith(span)
            }
          },
        },
      },
    }
  },
})

/**
 * tiptap-markdown only marks bullet/ordered lists as "tight" (no blank line
 * between items); do the same for task lists so `- [ ]` items stay together.
 */
const TightTaskLists = Extension.create({
  name: "tightTaskLists",
  addGlobalAttributes() {
    return [
      {
        types: ["taskList"],
        attributes: {
          tight: {
            default: true,
            parseHTML: (element) => element.getAttribute("data-tight") === "true" || !element.querySelector("p"),
            renderHTML: (attributes) => ({ "data-tight": attributes.tight ? "true" : null }),
          },
        },
      },
    ]
  },
})

export interface NoteExtensionsOptions {
  /** Passed to tiptap-markdown (the editor turns pasted Markdown into rich text). */
  transformPastedText?: boolean
  knownPersonIds?: Set<string> | null
}

/** The note editor's extensions. Markdown is the only stored format. */
export function noteExtensions(opts: NoteExtensionsOptions = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: { openOnClick: false, autolink: true },
      underline: false,
    }),
    UnderlineWithMarkdown,
    MarkdownHighlight.configure({ multicolor: false }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TightTaskLists,
    PersonMention.configure({ knownPersonIds: opts.knownPersonIds ?? null }),
    Markdown.configure({
      html: false,
      bulletListMarker: "-",
      transformPastedText: opts.transformPastedText ?? false,
      transformCopiedText: false,
    }),
  ]
}
