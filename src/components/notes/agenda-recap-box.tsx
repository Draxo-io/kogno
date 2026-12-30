"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { X } from "lucide-react"
import { formatDayMonth } from "@/lib/dates"

interface Recap {
  noteId: string
  title: string
  date: string | null
  text: string
  openTasks: { id: string; title: string }[]
}

const dismissKey = (sourceId: string) => `kogno:agenda-recap-dismissed:${sourceId}`
function isDismissed(sourceId: string) {
  try { return localStorage.getItem(dismissKey(sourceId)) === "1" } catch { return false }
}

/**
 * NOT-30: one paragraph about the previous meeting, above the agenda's editor.
 * Nothing is copied into the agenda; no recap, no box. `linksKey` changes when
 * the agenda's people or projects do, since they decide which meeting it is.
 */
export function AgendaRecapBox({ noteId, linksKey }: { noteId: string; linksKey: string }) {
  const [recap, setRecap] = useState<Recap | null>(null)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/notes/${encodeURIComponent(noteId)}/agenda-recap`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { recap: Recap | null } | null) => {
        if (!alive) return
        setRecap(d?.recap ?? null)
        setDismissed(!!d?.recap && isDismissed(d.recap.noteId))
      })
      .catch(() => {})
    return () => { alive = false }
  }, [noteId, linksKey])

  if (!recap || dismissed) return null
  const tasks = recap.openTasks
  return (
    <aside data-testid="agenda-recap" className="relative mb-3 rounded-lg border border-[var(--brand)]/25 bg-[var(--brand-tint)] px-3 py-2.5">
      <h3 className="pr-6 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--brand)]">
        From the last meeting{recap.date ? ` · ${formatDayMonth(recap.date)}` : ""}
      </h3>
      <button type="button" aria-label="Dismiss" className="absolute right-2 top-2 rounded p-0.5 text-[var(--ink-faint)] hover:text-[var(--ink)]"
        onClick={() => {
          try { localStorage.setItem(dismissKey(recap.noteId), "1") } catch {}
          setDismissed(true)
        }}>
        <X className="h-3.5 w-3.5" />
      </button>
      <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--ink-soft)]">{recap.text}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[var(--brand)]">
        <Link href={`/notes/${recap.noteId}`} className="hover:underline">Open the minutes →</Link>
        {tasks.length === 1 && <Link href={`/tasks?task=${tasks[0].id}`} className="hover:underline">1 task still open</Link>}
        {tasks.length > 1 && (
          <details className="w-full">
            <summary className="cursor-pointer hover:underline">{tasks.length} tasks still open</summary>
            <ul className="mt-1 space-y-0.5">
              {tasks.map((t) => <li key={t.id}><Link href={`/tasks?task=${t.id}`} className="hover:underline">{t.title}</Link></li>)}
            </ul>
          </details>
        )}
      </div>
    </aside>
  )
}
