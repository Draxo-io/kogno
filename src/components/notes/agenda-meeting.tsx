"use client"

import { useEffect, useState } from "react"
import { CalendarDays, ExternalLink, FolderOpen, Lightbulb, MapPin, Pencil, Play, Plus, Video, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Avatar } from "@/components/people/person-avatar"
import { dayLabel, shortDate } from "@/lib/meeting-labels"
import { plainPoint } from "@/lib/agenda-points"
import { splitPlatform } from "@/lib/meeting-platform"
import { projectPath } from "@/lib/utils"
import type { AgendaSuggestions } from "@/server/services/meetings"

/**
 * NOT-22: the head of an agenda created from a calendar event — date and
 * time, platform and link, the project and the invitees as removable chips —
 * and, for a recurring series, "From the last meeting, still open" with the
 * open tasks with those people, each added as a point with one tap.
 */

interface AgendaNote {
  date: string | null
  time: string | null
  eventEndAt?: string | null
  locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
  locationValue: string | null
  locationLink?: string | null
  projects: { projectId: string; project: { id: string; name: string; parent?: { id: string; name: string } | null } }[]
  people: { personId: string; person: { id: string; name: string; threeLetterCode: string; avatarUrl?: string | null } }[]
}

function endTimeOf(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
}

export function AgendaMeetingHeader({ note, onUpdate, onEditDetails, onStart }: {
  note: AgendaNote
  onUpdate: (data: Record<string, unknown>) => Promise<unknown>
  onEditDetails: () => void
  onStart: () => void
}) {
  const day = note.date ? note.date.slice(0, 10) : null
  const end = endTimeOf(note.eventEndAt)
  const platform = note.locationType === "VIDEO_CALL"
    ? splitPlatform(note.locationValue, note.locationLink).platform || note.locationValue || "Video call"
    : note.locationType === "LOCATION" ? note.locationValue || "In person" : null
  const link = note.locationLink || null

  const removePerson = (id: string) => onUpdate({ personIds: note.people.filter((p) => p.personId !== id).map((p) => p.personId) })

  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 px-3 py-2.5 text-sm dark:border-amber-900/60 dark:bg-amber-950/10" data-testid="agenda-meeting-header">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
        <CalendarDays className="h-3.5 w-3.5" />
        <span>
          {day ? dayLabel(day) : "No date"}
          {note.time && ` · ${note.time}${end ? `–${end}` : ""}`}
        </span>
        {platform && (
          <span className="inline-flex items-center gap-1">
            · {note.locationType === "VIDEO_CALL" ? <Video className="h-3.5 w-3.5" /> : <MapPin className="h-3.5 w-3.5" />}
            {link ? (
              <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 hover:text-foreground" title="Open the meeting link">
                {platform} <ExternalLink className="h-3 w-3" />
              </a>
            ) : platform}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={onEditDetails}>
            <Pencil className="h-3 w-3" /> Edit details
          </Button>
          <Button size="sm" className="h-7 gap-1 text-xs" onClick={onStart}>
            <Play className="h-3.5 w-3.5" /> Start
          </Button>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {note.projects.map((p) => (
          <span key={p.projectId} className="inline-flex items-center gap-1 rounded-full border bg-background px-2 py-0.5 text-xs">
            <FolderOpen className="h-3 w-3" /> {projectPath(p.project)}
          </span>
        ))}
        {note.people.map((p) => (
          <span key={p.personId} className="inline-flex items-center gap-1 rounded-full bg-secondary py-0.5 pl-0.5 pr-1 text-xs">
            <Avatar person={p.person} size={16} ring={false} />
            {p.person.name}
            <button type="button" aria-label={`Remove ${p.person.name}`} onClick={() => removePerson(p.personId)} className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground">
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <span className="text-[11px] text-muted-foreground">· from your calendar</span>
      </div>
    </div>
  )
}

export function AgendaSuggestionsBox({ noteId, onAdd }: { noteId: string; onAdd: (text: string) => void }) {
  const [data, setData] = useState<AgendaSuggestions | null>(null)
  const [added, setAdded] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    let alive = true
    fetch(`/api/notes/${encodeURIComponent(noteId)}/agenda-suggestions`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AgendaSuggestions | null) => { if (alive) setData(d) })
      .catch(() => {})
    return () => { alive = false }
  }, [noteId])

  if (!data) return null
  const points = data.points.filter((p) => !added.has(`p:${p}`))
  const groups = data.tasksByPerson
    .map((g) => ({ ...g, tasks: g.tasks.filter((t) => !added.has(`t:${t.id}`)) }))
    .filter((g) => g.tasks.length > 0)
  if (points.length === 0 && groups.length === 0) return null

  const add = (key: string, text: string) => {
    setAdded((prev) => new Set(prev).add(key))
    onAdd(text)
  }

  return (
    <div className="mt-3 space-y-3 rounded-lg border border-dashed bg-muted/20 px-3 py-2.5 text-sm" data-testid="agenda-suggestions">
      {points.length > 0 && (
        <div>
          <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Lightbulb className="h-3.5 w-3.5" />
            From the last meeting{data.lastMeeting?.date ? ` (${shortDate(data.lastMeeting.date)})` : ""}, still open:
          </p>
          <ul className="space-y-1">
            {points.map((p) => (
              <SuggestionItem key={p} text={plainPoint(p)} onAdd={() => add(`p:${p}`, p)} />
            ))}
          </ul>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.person.id}>
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Open tasks with {g.person.name.split(/\s+/)[0]}:</p>
          <ul className="space-y-1">
            {g.tasks.map((t) => (
              <SuggestionItem key={t.id} text={t.title} onAdd={() => add(`t:${t.id}`, t.title)} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function SuggestionItem({ text, onAdd }: { text: string; onAdd: () => void }) {
  return (
    <li>
      <button type="button" onClick={onAdd} className="flex w-full items-start gap-1.5 rounded px-1 py-0.5 text-left hover:bg-accent" aria-label={`Add “${text}” to the agenda`}>
        <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
        <span>{text}</span>
      </button>
    </li>
  )
}
