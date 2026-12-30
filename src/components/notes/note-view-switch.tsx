"use client"

import { Brain, Code2, Type } from "lucide-react"
import { cn } from "@/lib/utils"

/** NOT-19/20: three views of the same Markdown note. */
export type NoteView = "text" | "markdown" | "map"

const key = (noteId: string) => `kogno:note-view:${noteId}`

/** The last view used for this note on this device (Text by default). */
export function readNoteView(noteId: string): NoteView {
  try {
    const v = localStorage.getItem(key(noteId))
    return v === "markdown" || v === "map" ? v : "text"
  } catch {
    return "text"
  }
}

export function writeNoteView(noteId: string, view: NoteView) {
  try {
    if (view === "text") localStorage.removeItem(key(noteId))
    else localStorage.setItem(key(noteId), view)
  } catch {
    // Private mode: the view just isn't remembered.
  }
}

const OPTIONS: { value: NoteView; label: string; Icon: typeof Type }[] = [
  { value: "text", label: "Text", Icon: Type },
  { value: "markdown", label: "Markdown", Icon: Code2 },
  { value: "map", label: "Map", Icon: Brain },
]

export function NoteViewSwitch({ value, onChange }: { value: NoteView; onChange: (v: NoteView) => void }) {
  return (
    <div role="tablist" aria-label="Note view" className="inline-flex overflow-hidden rounded-md border text-xs">
      {OPTIONS.map(({ value: v, label, Icon }) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} onClick={() => onChange(v)}
          className={cn("inline-flex items-center gap-1 px-2.5 py-1", value === v ? "bg-primary text-primary-foreground" : "hover:bg-accent")}>
          <Icon className="h-3 w-3" /> {label}
        </button>
      ))}
    </div>
  )
}
