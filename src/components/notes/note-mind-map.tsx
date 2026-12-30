"use client"

import { useEffect, useRef, useState } from "react"
import "mind-elixir/style.css"
import { markdownToTree, treeToMarkdown, countNodes, type MapNode } from "@/lib/mindmap"

/**
 * NOT-19: the note's Markdown as a mind map (Mind Elixir). Headings and list
 * items are branches; every change is written back as Markdown, so search,
 * the MCP and the AI keep reading the same note. Tab adds a child, Enter a
 * sibling, double click edits, drag reorganises. Read-only on the phone.
 */
export function NoteMindMap({
  markdown,
  title,
  readOnly = false,
  onChange,
}: {
  markdown: string
  title: string
  readOnly?: boolean
  onChange?: (markdown: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const onChangeRef = useRef(onChange)
  const [nodes, setNodes] = useState(0)
  useEffect(() => { onChangeRef.current = onChange }, [onChange])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let disposed = false
    let instance: { destroy?: () => void } | null = null
    ;(async () => {
      const { default: MindElixir } = await import("mind-elixir")
      if (disposed) return
      const dark = document.documentElement.classList.contains("dark") ||
        window.matchMedia?.("(prefers-color-scheme: dark)").matches
      const mind = new MindElixir({
        el,
        direction: MindElixir.SIDE,
        editable: !readOnly,
        contextMenu: !readOnly,
        toolBar: true,
        keypress: !readOnly,
        allowUndo: !readOnly,
        ...(dark ? { theme: MindElixir.DARK_THEME } : {}),
      })
      const tree = markdownToTree(markdown, title)
      // The container is visible at this point: Mind Elixir measures the
      // nodes to draw the lines, and a hidden container measures as zero.
      mind.init({ nodeData: tree as never })
      setNodes(countNodes(tree))
      requestAnimationFrame(() => { if (!disposed) mind.scaleFit?.() })
      if (!readOnly) {
        mind.bus.addListener("operation", () => {
          const data = mind.getData().nodeData as unknown as MapNode
          setNodes(countNodes(data))
          onChangeRef.current?.(treeToMarkdown(data))
        })
      }
      instance = mind as unknown as { destroy?: () => void }
    })()
    return () => {
      disposed = true
      instance?.destroy?.()
      el.innerHTML = ""
    }
    // The map is rebuilt when the note or the mode changes, not on its own edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, readOnly])

  return (
    <div className="overflow-hidden rounded-lg border">
      <div ref={ref} className="h-[520px] w-full" data-testid="note-mind-map" />
      <div className="flex flex-wrap justify-between gap-2 border-t px-3 py-1.5 text-xs text-muted-foreground">
        <span>Saved as Markdown · {nodes} nodes</span>
        <span>{readOnly ? "Read only on the phone: edit in Text or Markdown" : "Tab: child · Enter: sibling · double click: edit · drag to move"}</span>
      </div>
    </div>
  )
}
