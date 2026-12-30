"use client"

import { useEditor, EditorContent } from "@tiptap/react"
import { noteExtensions } from "@/lib/markdown-extensions"
import { Bold, List, ListOrdered, Highlighter, Undo2, Redo2, ClipboardCopy, Check } from "lucide-react"
import { cn } from "@/lib/utils"
import { useCallback, useEffect, useState, useRef } from "react"

interface NoteEditorProps {
  /** Markdown — pass `noteMarkdown(note)` (src/lib/note-body.ts), never the legacy JSON. */
  content: string | null
  /** Emits markdown string on change */
  onChange: (markdown: string) => void
  editable?: boolean
  /**
   * VOZ-03: filled with a function that inserts text at the cursor, so the
   * note's header mic can dictate into this editor. The mic lives in the
   * header (visible for protected notes too), not in this toolbar.
   */
  insertRef?: React.RefObject<((text: string) => void) | null>
}

// Shared with the server-side JSON → Markdown conversion (NOT-20). Module-level
// so re-renders don't hand useEditor a fresh extension list.
const EDITOR_EXTENSIONS = noteExtensions({ transformPastedText: true })

export function NoteEditor({ content, onChange, editable = true, insertRef }: NoteEditorProps) {
  const [copied, setCopied] = useState(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const editor = useEditor({
    extensions: EDITOR_EXTENSIONS,
    content: content ?? "",
    editable,
    onUpdate: ({ editor }) => {
      // Emit markdown string
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const md = (editor.storage as any).markdown.getMarkdown()
      onChangeRef.current(md)
    },
    editorProps: {
      attributes: {
        class: "prose prose-sm max-w-none focus:outline-none min-h-[350px] px-4 py-3",
      },
    },
  })

  const handleCopy = async () => {
    if (!editor) return
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const markdown = (editor.storage as any).markdown.getMarkdown()
    await navigator.clipboard.writeText(markdown)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  // VOZ-02: dictated text goes where the cursor is (TipTap keeps the
  // selection while the mic has focus), spaced from the words around it.
  const insertDictated = useCallback((text: string) => {
    if (!editor) return
    const { from, to } = editor.state.selection
    const before = from > 1 ? editor.state.doc.textBetween(from - 1, from, " ", " ") : ""
    const after = editor.state.doc.textBetween(to, Math.min(to + 1, editor.state.doc.content.size), " ", " ")
    const lead = before && !/\s/.test(before) && !/^[,.;:!?)]/.test(text) ? " " : ""
    const trail = after && !/\s/.test(after) && !/^[,.;:!?)]/.test(after) ? " " : ""
    editor.chain().focus().insertContentAt({ from, to }, `${lead}${text.trim()}${trail}`).run()
  }, [editor])

  // VOZ-03: hand the header mic a way in (and take it back on unmount).
  useEffect(() => {
    if (!insertRef) return
    insertRef.current = insertDictated
    return () => { insertRef.current = null }
  }, [insertRef, insertDictated])

  useEffect(() => {
    if (editor) {
      // false: toggling editability must not emit an "update" -- it used to
      // trigger an autosave (and an EDITED journal entry) just by opening a note.
      editor.setEditable(editable, false)
    }
  }, [editor, editable])

  if (!editor) return null

  return (
    <div className="rounded-md border">
      <div className="flex items-center gap-0.5 border-b px-2 py-1.5">
          {editable && (
            <>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleBold().run()}
                active={editor.isActive("bold")}
              >
                <Bold className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleBulletList().run()}
                active={editor.isActive("bulletList")}
              >
                <List className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleOrderedList().run()}
                active={editor.isActive("orderedList")}
              >
                <ListOrdered className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().toggleHighlight().run()}
                active={editor.isActive("highlight")}
              >
                <Highlighter className="h-4 w-4" />
              </ToolbarButton>

              <div className="mx-1 h-5 w-px bg-border" />

              <ToolbarButton
                onClick={() => editor.chain().focus().undo().run()}
                active={false}
                disabled={!editor.can().undo()}
              >
                <Undo2 className="h-4 w-4" />
              </ToolbarButton>
              <ToolbarButton
                onClick={() => editor.chain().focus().redo().run()}
                active={false}
                disabled={!editor.can().redo()}
              >
                <Redo2 className="h-4 w-4" />
              </ToolbarButton>

              <div className="mx-1 h-5 w-px bg-border" />
            </>
          )}

          {/* Copy as Markdown — always visible */}
          <ToolbarButton onClick={handleCopy} active={false} title="Copy as Markdown">
            {copied
              ? <Check className="h-4 w-4 text-green-600" />
              : <ClipboardCopy className="h-4 w-4" />}
          </ToolbarButton>
        </div>
      <EditorContent editor={editor} />
    </div>
  )
}

function ToolbarButton({
  onClick,
  active,
  disabled,
  title,
  children,
}: {
  onClick: () => void
  active: boolean
  disabled?: boolean
  title?: string
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "rounded p-1.5 transition-colors",
        active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
        disabled && "opacity-40 pointer-events-none"
      )}
    >
      {children}
    </button>
  )
}
