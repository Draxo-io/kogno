import { Suspense } from "react"
import { QuickMeetingNote } from "@/components/calendar/quick-meeting-note"

/** /notes/quick?event=<id>[&open=1] — where a meeting notification lands (NOT-12). */
export default function QuickMeetingNotePage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-muted-foreground">Loading…</div>}>
      <QuickMeetingNote />
    </Suspense>
  )
}
