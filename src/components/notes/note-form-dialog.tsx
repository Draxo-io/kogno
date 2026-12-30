"use client"

import { openNewProjectDialog } from "@/components/projects/new-project-dialog"
import { useState, useEffect, useRef, useMemo, useCallback } from "react"
import { useRouter } from "next/navigation"
import { PersonOptionLabel } from "@/components/people/person-option-label"
import { Avatar } from "@/components/people/person-avatar"
import { PersonConflictBlock, type ConflictCandidate } from "@/components/people/person-conflict"
import { rankPeople } from "@/lib/person-hint"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { TimeSelect } from "@/components/ui/time-select"
import { Label } from "@/components/ui/label"
import {
  MapPin, X, Plus, Loader2, AlertTriangle, ExternalLink, CalendarClock, Video, Phone, Search, Check, Pencil, LocateFixed,
} from "lucide-react"
import { cn, normalizeSearch } from "@/lib/utils"
import { classifyContactInput } from "@/lib/contact-input"
import { filterTitles, matchTitle, normalizeTitle, type FrequentTitle } from "@/lib/note-titles"
import { formatDistance, getCurrentPosition, reverseGeocode, sortPlacesByDistance, type Coords } from "@/lib/geolocation"
import { meetingNotePayload, meetingStatusLabel, type MeetingSuggestion } from "@/lib/meeting-note-payload"

/**
 * New note / agenda (NOT-13, NOT-04, NOT-15, NOT-16).
 *
 *   0. A meeting running now or ended < 2 h ago? "Is this the meeting X?"
 *      fills everything and links the note to the event.
 *   1. Project first: chips with the recently used projects, search for others.
 *   2. Title: the project's most repeated titles (dates stripped) show as soon
 *      as the field gets focus; typing filters them.
 *   3. People: a repeated title brings the people of its last note, already
 *      selected; otherwise the project's usual people are suggestions.
 *   4. Date and time now; how it happens — Video (platform chips, most used
 *      first), Phone, In person ("Use my location", places used before,
 *      nearest first) — from the last time with that title.
 */

export interface NoteFormData {
  title: string
  isDraft?: boolean
  date?: string
  time?: string
  locationType?: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
  locationValue?: string
  locationLink?: string | null
  locationLat?: number | null
  locationLng?: number | null
  calendarEventId?: string | null
  eventEndAt?: string | null
  driveFiles?: MeetingSuggestion["driveFiles"]
  projectIds?: string[]
  personIds?: string[]
}

interface Project {
  id: string
  name: string
  hasChildren?: boolean
}

interface Person {
  id: string
  name: string
  email?: string | null
  threeLetterCode: string
  phone?: string | null
  company?: string | null
  avatarUrl?: string | null
  possibleDuplicate?: boolean
  _count?: { notes?: number; tasks?: number; projects?: number }
}

interface ExistingDraft {
  id: string
  title: string
  projects: { projectId: string }[]
}

interface Suggestions {
  recentProjects: Project[]
  titles: {
    title: string
    count: number
    lastDate: string | null
    people: Person[]
    locationType: NoteFormData["locationType"]
    locationValue: string | null
    locationLink: string | null
  }[]
  projectPeople: Person[]
  platforms: { name: string; count: number }[]
  places: { name: string; lat: number | null; lng: number | null; count: number }[]
}

type SugTitle = Suggestions["titles"][number]

interface NoteFormDialogProps {
  open: boolean
  onClose: () => void
  onSave: (data: NoteFormData) => void | Promise<void>
  projects: Project[]
  people: Person[]
  mode?: "note" | "draft"
  existingDrafts?: ExistingDraft[]
}

type LocType = "" | "LOCATION" | "VOICE_CALL" | "VIDEO_CALL"

function getNowDate() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function getNowTime() {
  const d = new Date()
  const h = d.getHours()
  const m = Math.floor(d.getMinutes() / 15) * 15
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

const fmtShort = (day: string | null) =>
  day ? new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : ""

export function NoteFormDialog({
  open,
  onClose,
  onSave,
  projects: initialProjects,
  people: initialPeople,
  mode = "note",
  existingDrafts,
}: NoteFormDialogProps) {
  const router = useRouter()
  const isDraftMode = mode === "draft"
  const [title, setTitle] = useState("")
  const [date, setDate] = useState("")
  const [time, setTime] = useState("")
  const [locationType, setLocationType] = useState<LocType>("")
  const [locationValue, setLocationValue] = useState("")
  const [locationLink, setLocationLink] = useState<string | null>(null)
  const [coords, setCoords] = useState<Coords | null>(null)
  const [selectedProjects, setSelectedProjects] = useState<Project[]>([])
  const [selectedPeople, setSelectedPeople] = useState<Person[]>([])
  const [conflictDismissed, setConflictDismissed] = useState(false)

  // NOT-04
  const [meeting, setMeeting] = useState<MeetingSuggestion | null>(null)
  const [meetingDismissed, setMeetingDismissed] = useState(false)
  const [linkedMeeting, setLinkedMeeting] = useState<MeetingSuggestion | null>(null)

  // Suggestions (NOT-13/15/16)
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null)
  const [recentProjects, setRecentProjects] = useState<Project[]>([])
  const [titleOpen, setTitleOpen] = useState(false)
  const [customPlatforms, setCustomPlatforms] = useState<string[]>([])
  const [otherPlatform, setOtherPlatform] = useState<string | null>(null)
  const [here, setHere] = useState<Coords | null>(null)

  // Project search
  const [allProjects, setAllProjects] = useState<Project[]>(initialProjects)
  const [projectSearchOpen, setProjectSearchOpen] = useState(false)
  const [projectQuery, setProjectQuery] = useState("")
  const [creatingProject, setCreatingProject] = useState(false)

  // People search
  const [allPeople, setAllPeople] = useState<Person[]>(initialPeople)
  const [personQuery, setPersonQuery] = useState("")
  const [personDropdownOpen, setPersonDropdownOpen] = useState(false)
  const [creatingPerson, setCreatingPerson] = useState(false)
  const [personCandidates, setPersonCandidates] = useState<ConflictCandidate[]>([])
  const [conflictName, setConflictName] = useState("")
  const personBoxRef = useRef<HTMLDivElement>(null)
  const titleBoxRef = useRef<HTMLDivElement>(null)

  const [geoLoading, setGeoLoading] = useState(false)
  const [dateError, setDateError] = useState(false)

  useEffect(() => { setAllProjects(initialProjects) }, [initialProjects])
  useEffect(() => { setAllPeople(initialPeople) }, [initialPeople])

  const loadSuggestions = useCallback(async (projectId?: string) => {
    try {
      const res = await fetch(`/api/notes/suggestions${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`)
      if (!res.ok) return
      const data: Suggestions = await res.json()
      setSuggestions(data)
      if (!projectId) setRecentProjects(data.recentProjects)
    } catch {
      // Suggestions are a convenience; the form works without them.
    }
  }, [])

  // Defaults whenever the dialog opens.
  useEffect(() => {
    if (!open) return
    setTitle("")
    setDate(isDraftMode ? "" : getNowDate())
    setTime(isDraftMode ? "" : getNowTime())
    setLocationType("")
    setLocationValue("")
    setLocationLink(null)
    setCoords(null)
    setSelectedProjects([])
    setSelectedPeople([])
    setConflictDismissed(false)
    setProjectQuery("")
    setProjectSearchOpen(false)
    setPersonQuery("")
    setPersonDropdownOpen(false)
    setPersonCandidates([])
    setCreatingPerson(false)
    setMeeting(null)
    setMeetingDismissed(false)
    setLinkedMeeting(null)
    setOtherPlatform(null)
    setDateError(false)
    loadSuggestions()
    if (!isDraftMode) {
      // NOT-04: a meeting running now or just ended comes first.
      fetch("/api/calendar/meetings")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const m = (data?.meetings ?? []).find((x: MeetingSuggestion) => !x.existingNoteId)
          if (m) setMeeting(m)
        })
        .catch(() => {})
    }
  }, [open, isDraftMode, loadSuggestions])

  // The first project chosen drives the title and people suggestions.
  const firstProjectId = selectedProjects[0]?.id
  useEffect(() => {
    if (open) loadSuggestions(firstProjectId)
  }, [open, firstProjectId, loadSuggestions])

  useEffect(() => { setConflictDismissed(false) }, [selectedProjects])

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (personBoxRef.current && !personBoxRef.current.contains(e.target as Node)) setPersonDropdownOpen(false)
      if (titleBoxRef.current && !titleBoxRef.current.contains(e.target as Node)) setTitleOpen(false)
    }
    document.addEventListener("mousedown", handleClick)
    return () => document.removeEventListener("mousedown", handleClick)
  }, [])

  const conflictDraft = useMemo<ExistingDraft | null>(() => {
    if (!existingDrafts || conflictDismissed || selectedProjects.length === 0) return null
    const selectedIds = new Set(selectedProjects.map((p) => p.id))
    return existingDrafts.find((d) => d.projects.some((p) => selectedIds.has(p.projectId))) ?? null
  }, [existingDrafts, selectedProjects, conflictDismissed])

  // ── NOT-04: accept the calendar meeting ──
  const acceptMeeting = (m: MeetingSuggestion) => {
    const payload = meetingNotePayload(m)
    setLinkedMeeting(m)
    setTitle(m.title)
    setDate(m.date)
    setTime(m.time)
    setLocationType((m.locationType ?? "") as LocType)
    setLocationValue(m.locationValue ?? "")
    setLocationLink(m.locationLink)
    const projectsById = new Map(allProjects.map((p) => [p.id, p]))
    setSelectedProjects(payload.projectIds.map((id) => projectsById.get(id) ?? m.suggestedProjects.find((p) => p.id === id)!).filter(Boolean))
    const peopleById = new Map(allPeople.map((p) => [p.id, p]))
    setSelectedPeople(m.matchedPeople.map((p) => peopleById.get(p.id) ?? { ...p }))
    setMeeting(null)
  }

  // ── Projects ──
  const toggleProject = (p: Project) => {
    setSelectedProjects((prev) => (prev.some((x) => x.id === p.id) ? prev.filter((x) => x.id !== p.id) : [...prev, p]))
  }

  const projectChips = useMemo(() => {
    const chips = [...recentProjects]
    for (const p of selectedProjects) if (!chips.some((c) => c.id === p.id)) chips.push(p)
    return chips
  }, [recentProjects, selectedProjects])

  const filteredProjects = useMemo(() => {
    const ids = new Set(selectedProjects.map((p) => p.id))
    const q = normalizeSearch(projectQuery)
    return allProjects.filter((p) => !p.hasChildren && !ids.has(p.id) && normalizeSearch(p.name).includes(q)).slice(0, 20)
  }, [allProjects, selectedProjects, projectQuery])

  const projectQueryExact = useMemo(
    () => allProjects.some((p) => normalizeSearch(p.name) === normalizeSearch(projectQuery.trim())),
    [allProjects, projectQuery],
  )

  const createAndSelectProject = async () => {
    const name = projectQuery.trim()
    if (!name) return
    setCreatingProject(true)
    try {
      // UNI-09: the full dialog, with "Where do the files live?".
      const p = await openNewProjectDialog({ name })
      if (p) {
        const created = p as unknown as Project
        setAllProjects((prev) => [created, ...prev])
        setSelectedProjects((prev) => [...prev, created])
        setProjectQuery("")
        setProjectSearchOpen(false)
      }
    } finally {
      setCreatingProject(false)
    }
  }

  // ── Titles ──
  // The server already grouped and counted; these entries let the shared
  // helpers filter and match what is typed.
  const titleEntries = useMemo<FrequentTitle<SugTitle & { id: string; date: string | null }>[]>(
    () => (suggestions?.titles ?? []).map((t) => ({
      key: normalizeTitle(t.title), title: t.title, count: t.count, lastDate: t.lastDate,
      last: { ...t, id: t.title, date: t.lastDate },
    })),
    [suggestions],
  )
  const shownTitles = useMemo(() => filterTitles(titleEntries, title), [titleEntries, title])

  const applyTitle = (t: SugTitle) => {
    setTitle(t.title)
    setTitleOpen(false)
    // Decided 2026-10-05: the people of the last note with this title come selected.
    if (t.people.length) setSelectedPeople(t.people.map((p) => allPeople.find((a) => a.id === p.id) ?? p))
    if (!linkedMeeting && t.locationType) {
      setLocationType(t.locationType)
      setLocationValue(t.locationValue ?? "")
      setLocationLink(t.locationLink)
    }
  }

  // Typing an exact repeated title also brings its people (once).
  const appliedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const hit = matchTitle(titleEntries, title)
    if (hit && appliedKeyRef.current !== hit.key && selectedPeople.length === 0) {
      appliedKeyRef.current = hit.key
      if (hit.last.people.length) setSelectedPeople(hit.last.people.map((p) => allPeople.find((a) => a.id === p.id) ?? p))
    }
  }, [title, titleEntries, selectedPeople.length, allPeople])

  // ── People ──
  const usualPeople = useMemo(() => {
    const ids = new Set(selectedPeople.map((p) => p.id))
    return (suggestions?.projectPeople ?? []).filter((p) => !ids.has(p.id)).slice(0, 6)
  }, [suggestions, selectedPeople])

  const filteredPeople = useMemo(() => {
    const ids = new Set(selectedPeople.map((p) => p.id))
    const q = normalizeSearch(personQuery)
    return rankPeople(allPeople.filter((p) => !ids.has(p.id) && (normalizeSearch(p.name).includes(q) || (p.email && normalizeSearch(p.email).includes(q))))).slice(0, 30)
  }, [allPeople, selectedPeople, personQuery])

  const personQueryExact = useMemo(() => {
    const q = normalizeSearch(personQuery.trim())
    return allPeople.some((p) => normalizeSearch(p.name) === q || (p.email && normalizeSearch(p.email) === q))
  }, [allPeople, personQuery])

  const addPerson = (person: Person) => {
    setSelectedPeople((prev) => (prev.some((p) => p.id === person.id) ? prev : [...prev, person]))
    setPersonQuery("")
    setPersonDropdownOpen(false)
    setPersonCandidates([])
  }

  const createPerson = async (force = false) => {
    const raw = (force ? conflictName : personQuery).trim()
    if (!raw) return
    setCreatingPerson(true)
    try {
      const parsed = classifyContactInput(raw)
      const url = force ? "/api/people?force=1" : parsed.email ? "/api/people/lookup" : "/api/people"
      const body = parsed.email && !force ? { email: parsed.email } : parsed
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (res.status === 409) {
        const data = await res.json().catch(() => ({}))
        setConflictName(raw)
        setPersonCandidates((data.candidates ?? []) as ConflictCandidate[])
        setPersonDropdownOpen(false)
        return
      }
      if (res.ok) {
        const person: Person = await res.json()
        if (!res.headers.get("X-Duplicate")) setAllPeople((prev) => [person, ...prev])
        addPerson(person)
      }
    } finally {
      setCreatingPerson(false)
    }
  }

  // ── Platform (NOT-15) ──
  const platformChips = useMemo(() => {
    const names = (suggestions?.platforms ?? []).map((p) => p.name)
    for (const c of customPlatforms) if (!names.some((n) => n.toLowerCase() === c.toLowerCase())) names.push(c)
    if (locationValue && locationType === "VIDEO_CALL" && !names.some((n) => n.toLowerCase() === locationValue.toLowerCase())) names.push(locationValue)
    return names.slice(0, 7)
  }, [suggestions, customPlatforms, locationValue, locationType])

  const chooseType = (t: LocType) => {
    const next = locationType === t ? "" : t
    setLocationType(next)
    if (next !== locationType) {
      setLocationValue("")
      setLocationLink(null)
      setCoords(null)
    }
    // The most used platform comes preselected.
    if (next === "VIDEO_CALL") setLocationValue(suggestions?.platforms[0]?.name ?? "Google Meet")
  }

  // ── Place (NOT-16) ──
  const places = useMemo(() => sortPlacesByDistance(suggestions?.places ?? [], here).slice(0, 5), [suggestions, here])

  const useMyLocation = async () => {
    setGeoLoading(true)
    try {
      const c = await getCurrentPosition()
      setHere(c)
      const near = sortPlacesByDistance(suggestions?.places ?? [], c)[0]
      // Within ~100 m of a place used before: that's where we are.
      if (near?.distance !== null && near?.distance !== undefined && near.distance < 100) {
        setLocationValue(near.name)
        setCoords({ lat: near.lat!, lng: near.lng! })
      } else {
        setLocationValue(await reverseGeocode(c))
        setCoords(c)
      }
    } catch {
      // Permission refused or no fix: the field stays editable.
    } finally {
      setGeoLoading(false)
    }
  }

  // ── Save ──
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)

  const buildData = (): NoteFormData => ({
    title: title.trim() || "Untitled Note",
    isDraft: isDraftMode,
    date: date || undefined,
    time: time || undefined,
    locationType: locationType || null,
    locationValue: locationValue || undefined,
    locationLink: locationType === "VIDEO_CALL" ? locationLink : null,
    locationLat: locationType === "LOCATION" ? coords?.lat ?? null : null,
    locationLng: locationType === "LOCATION" ? coords?.lng ?? null : null,
    calendarEventId: linkedMeeting?.eventId ?? null,
    eventEndAt: linkedMeeting?.end ?? null,
    driveFiles: linkedMeeting?.driveFiles,
    projectIds: selectedProjects.length > 0 ? selectedProjects.map((p) => p.id) : undefined,
    personIds: selectedPeople.length > 0 ? selectedPeople.map((p) => p.id) : undefined,
  })

  const runSave = async (data: NoteFormData) => {
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true)
    try {
      await onSave(data)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault()
    if (!isDraftMode && !date) {
      setDateError(true)
      return
    }
    setDateError(false)
    runSave(buildData())
  }

  const handleSaveAsDraft = () => {
    runSave({ ...buildData(), isDraft: true, date: undefined, time: undefined })
  }

  const step = (n: number, label: string, extra?: React.ReactNode) => (
    <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-muted text-[10px]">{n}</span>
      {label}
      {extra}
    </div>
  )

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isDraftMode ? "New Agenda" : "New Note"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleCreate} className="space-y-5">
          {/* 0 · Is this the meeting X? (NOT-04) */}
          {meeting && !meetingDismissed && !linkedMeeting && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-sm dark:border-indigo-900 dark:bg-indigo-950/40" data-testid="meeting-match">
              <CalendarClock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div className="min-w-0 flex-1">
                <p className="font-medium text-indigo-950 dark:text-indigo-100">Is this the meeting “{meeting.title}”?</p>
                <p className="text-xs text-indigo-700/80 dark:text-indigo-300/80">
                  {meetingStatusLabel(meeting)}
                  {meeting.matchedPeople.length > 0 && ` · ${meeting.matchedPeople.map((p) => p.name.split(/\s+/)[0]).join(", ")}`}
                </p>
              </div>
              <Button type="button" size="sm" className="h-7 text-xs" onClick={() => acceptMeeting(meeting)}>Yes, it is</Button>
              <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setMeetingDismissed(true)}>No</Button>
            </div>
          )}
          {linkedMeeting && (
            <div className="flex items-center gap-2 rounded-md bg-indigo-50 px-3 py-1.5 text-xs text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200">
              <Check className="h-3.5 w-3.5" /> Linked to “{linkedMeeting.title}” in your calendar
              <button type="button" className="ml-auto underline-offset-2 hover:underline" onClick={() => setLinkedMeeting(null)}>Unlink</button>
            </div>
          )}

          {/* 1 · Project */}
          <div className="space-y-2">
            {step(1, "Project")}
            <div className="flex flex-wrap gap-1.5">
              {projectChips.map((p) => {
                const on = selectedProjects.some((s) => s.id === p.id)
                return (
                  <button key={p.id} type="button" onClick={() => toggleProject(p)}
                    className={cn("rounded-full border px-2.5 py-1 text-xs transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}>
                    {on && <Check className="mr-1 inline h-3 w-3" />}{p.name}
                  </button>
                )
              })}
              <button type="button" onClick={() => setProjectSearchOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent">
                <Search className="h-3 w-3" /> other…
              </button>
            </div>
            {projectSearchOpen && (
              <div className="relative">
                <Input autoFocus value={projectQuery} onChange={(e) => setProjectQuery(e.target.value)} placeholder="Search or create project..." className="h-8 text-sm" />
                {(projectQuery || filteredProjects.length > 0) && (
                  <div className="absolute z-50 mt-1 max-h-48 w-full overflow-auto rounded-md border bg-popover shadow-md">
                    {filteredProjects.map((p) => (
                      <button key={p.id} type="button" onClick={() => { toggleProject(p); setProjectQuery(""); setProjectSearchOpen(false) }}
                        className="flex w-full items-center px-3 py-2 text-left text-sm hover:bg-accent">{p.name}</button>
                    ))}
                    {projectQuery.trim() && !projectQueryExact && (
                      <button type="button" onClick={createAndSelectProject} disabled={creatingProject}
                        className="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-sm font-medium text-primary hover:bg-accent">
                        {creatingProject ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                        Create &ldquo;{projectQuery.trim()}&rdquo;
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 2 · Title */}
          <div className="space-y-2" ref={titleBoxRef}>
            {step(2, "Title")}
            <div className="relative">
              <Input
                id="note-title"
                value={title}
                onChange={(e) => { setTitle(e.target.value); setTitleOpen(true) }}
                onFocus={() => setTitleOpen(true)}
                onKeyDown={(e) => { if (e.key === "Escape") setTitleOpen(false) }}
                placeholder="Note title..."
                autoComplete="off"
              />
              {titleOpen && shownTitles.length > 0 && (
                <div className="absolute z-50 mt-1 max-h-56 w-full overflow-auto rounded-md border bg-popover shadow-md" data-testid="title-suggestions">
                  {shownTitles.map((t) => (
                    <button key={t.key} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => applyTitle(t.last)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent">
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{t.count}×{t.lastDate && ` · last ${fmtShort(t.lastDate)}`}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* 3 · People */}
          <div className="space-y-2" ref={personBoxRef}>
            {step(3, "People")}
            {selectedPeople.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedPeople.map((p) => (
                  <span key={p.id} className="inline-flex items-center gap-1 rounded-full border bg-secondary py-0.5 pl-0.5 pr-1 text-xs">
                    <Avatar person={p} size={18} ring={false} />
                    {p.name}
                    <button type="button" aria-label={`Remove ${p.name}`} onClick={() => setSelectedPeople((prev) => prev.filter((x) => x.id !== p.id))} className="rounded-full p-0.5 hover:bg-muted-foreground/20">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {usualPeople.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-muted-foreground">Usually in {selectedProjects[0]?.name}:</span>
                {usualPeople.map((p) => (
                  <button key={p.id} type="button" onClick={() => addPerson(allPeople.find((a) => a.id === p.id) ?? p)}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed py-0.5 pl-0.5 pr-2 text-xs text-muted-foreground hover:bg-accent">
                    <Avatar person={p} size={16} ring={false} /> + {p.name.split(/\s+/)[0]}
                  </button>
                ))}
              </div>
            )}
            <div className="relative">
              <Input
                value={personQuery}
                onChange={(e) => { setPersonQuery(e.target.value); setPersonDropdownOpen(true); setPersonCandidates([]) }}
                onFocus={() => setPersonDropdownOpen(true)}
                onKeyDown={(e) => {
                  // Enter picks the first match (or creates), instead of submitting the form.
                  if (e.key === "Enter" && personQuery.trim()) {
                    e.preventDefault()
                    if (filteredPeople[0]) addPerson(filteredPeople[0])
                    else createPerson()
                  }
                }}
                placeholder="Search or create person..."
                className="h-8 text-sm"
              />
              {personDropdownOpen && personQuery.trim() && (
                <div className="absolute z-50 mt-1 max-h-48 w-full overflow-auto rounded-md border bg-popover shadow-md">
                  {filteredPeople.map((p) => (
                    <button key={p.id} type="button" onClick={() => addPerson(p)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent">
                      <Avatar person={p} size={20} ring={false} />
                      <PersonOptionLabel person={p} />
                    </button>
                  ))}
                  {!personQueryExact && (
                    <button type="button" onClick={() => createPerson()} disabled={creatingPerson}
                      className="flex w-full items-center gap-2 border-t px-3 py-2 text-left text-sm font-medium text-primary hover:bg-accent">
                      {creatingPerson ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                      Create &ldquo;{personQuery.trim()}&rdquo;
                    </button>
                  )}
                </div>
              )}
            </div>
            <PersonConflictBlock
              typed={conflictName}
              candidates={personCandidates}
              creating={creatingPerson}
              onPick={(c) => addPerson(allPeople.find((a) => a.id === c.id) ?? { ...c, threeLetterCode: "" })}
              onCreateAnyway={() => createPerson(true)}
              onCancel={() => setPersonCandidates([])}
            />
          </div>

          {/* 4 · When and where */}
          <div className="space-y-3">
            {step(4, isDraftMode ? "Where" : "When and where")}
            {!isDraftMode && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="note-date" className={cn("text-xs", dateError && "text-destructive")}>Date <span className="text-destructive">*</span></Label>
                  <DateInput id="note-date" value={date} onChange={(v) => { setDate(v); if (v) setDateError(false) }}
                    className={dateError ? "border-destructive focus-visible:ring-destructive" : ""} />
                  {dateError && <p className="text-xs text-destructive">Date is required for notes.</p>}
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Time</Label>
                  <TimeSelect value={time} onChange={setTime} />
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How it happens">
              {([["VIDEO_CALL", "Video", Video], ["VOICE_CALL", "Phone", Phone], ["LOCATION", "In person", MapPin]] as const).map(([t, label, Icon]) => (
                <button key={t} type="button" role="radio" aria-checked={locationType === t} onClick={() => chooseType(t)}
                  className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs", locationType === t ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent")}>
                  <Icon className="h-3 w-3" /> {label}
                </button>
              ))}
            </div>

            {locationType === "VIDEO_CALL" && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap gap-1.5" data-testid="platform-chips">
                  {platformChips.map((name) => {
                    const on = locationValue.toLowerCase() === name.toLowerCase()
                    return (
                      <button key={name} type="button" onClick={() => { setLocationValue(name); setOtherPlatform(null) }}
                        className={cn("rounded-full border px-2.5 py-1 text-xs", on ? "border-primary bg-primary/10 font-medium text-primary" : "hover:bg-accent")}>
                        {on && <Check className="mr-1 inline h-3 w-3" />}{name}
                      </button>
                    )
                  })}
                  <button type="button" onClick={() => setOtherPlatform("")}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent">
                    <Pencil className="h-3 w-3" /> other…
                  </button>
                </div>
                {otherPlatform !== null && (
                  <Input autoFocus value={otherPlatform} placeholder="Platform name"
                    onChange={(e) => setOtherPlatform(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        const v = otherPlatform.trim()
                        if (v) { setCustomPlatforms((prev) => [...prev, v]); setLocationValue(v) }
                        setOtherPlatform(null)
                      }
                    }}
                    onBlur={() => {
                      const v = otherPlatform.trim()
                      if (v) { setCustomPlatforms((prev) => [...prev, v]); setLocationValue(v) }
                      setOtherPlatform(null)
                    }}
                    className="h-8 text-sm" />
                )}
                {locationLink && (
                  <a href={locationLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <ExternalLink className="h-3 w-3" /> {locationLink.replace(/^https?:\/\//, "").slice(0, 48)}
                  </a>
                )}
              </div>
            )}

            {locationType === "VOICE_CALL" && (
              <Input value={locationValue} onChange={(e) => setLocationValue(e.target.value)} placeholder="Phone number (optional)" className="h-8 text-sm" />
            )}

            {locationType === "LOCATION" && (
              <div className="space-y-2">
                <Button type="button" variant="outline" className="w-full gap-2" onClick={useMyLocation} disabled={geoLoading}>
                  {geoLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4" />} Use my location
                </Button>
                <Input value={locationValue} onChange={(e) => { setLocationValue(e.target.value); setCoords(null) }} placeholder="Address or place..." className="h-8 text-sm" />
                {places.length > 0 && (
                  <div className="flex flex-col gap-1">
                    {places.map((p) => (
                      <button key={p.name} type="button"
                        onClick={() => { setLocationValue(p.name); setCoords(p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng } : null) }}
                        className={cn("flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs hover:bg-accent", locationValue === p.name && "border-primary")}>
                        <MapPin className="h-3 w-3 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        <span className="shrink-0 text-muted-foreground">{p.distance !== null ? (p.distance < 100 ? "here" : formatDistance(p.distance)) : `used ${p.count}×`}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Existing agenda for the project */}
          {conflictDraft && (
            <div className="flex flex-wrap items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm dark:border-amber-800 dark:bg-amber-950/20">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300">Agenda already exists for this project</p>
                <p className="mt-0.5 truncate text-xs text-amber-700 dark:text-amber-400">&ldquo;{conflictDraft.title}&rdquo;</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => { router.push(`/notes/${conflictDraft.id}`); onClose() }}
                    className="flex items-center gap-1 text-xs font-medium text-amber-800 underline underline-offset-2 hover:text-amber-900 dark:text-amber-300">
                    {isDraftMode ? "Edit existing" : "Open agenda"} <ExternalLink className="h-3 w-3" />
                  </button>
                  <button type="button" onClick={() => setConflictDismissed(true)}
                    className="text-xs text-amber-700 underline underline-offset-2 hover:text-amber-900 dark:text-amber-400">
                    {isDraftMode ? "Create new agenda anyway" : "Use as starting point"}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <span className="mr-auto hidden text-[11px] text-muted-foreground sm:inline">Enter creates</span>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
            {isDraftMode ? (
              <Button type="submit" disabled={saving}>
                {saving ? (<><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Saving…</>) : "Create agenda"}
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={handleSaveAsDraft} disabled={saving}>Save as Agenda</Button>
                <Button type="submit" disabled={saving}>
                  {saving ? (<><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />Creating…</>) : "Create"}
                </Button>
              </>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
