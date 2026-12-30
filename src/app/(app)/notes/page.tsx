import { Suspense } from "react"
import { NotesList } from "@/components/notes/notes-list"

export default function NotesPage() {
  // NotesList reads ?tab= (NOT-22).
  return (
    <Suspense fallback={<div className="flex items-center justify-center p-12 text-muted-foreground">Loading notes...</div>}>
      <NotesList />
    </Suspense>
  )
}
