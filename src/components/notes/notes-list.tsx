"use client"

import { McpBadge } from "@/components/ui/mcp-badge"
import { useState, useMemo, useCallback, useRef, useEffect } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Plus, FileText, PencilLine, Search, X, ChevronRight, Video, Clock, Archive, Bot, ChevronDown, Check, Inbox } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DateInput } from "@/components/ui/date-input"
import { useNotes } from "@/hooks/use-notes"
import { useProjects } from "@/hooks/use-projects"
import { usePeople } from "@/hooks/use-people"
import { NoteFormDialog, type NoteFormData } from "./note-form-dialog"
import { cn, normalizeSearch } from "@/lib/utils"
import type { NoteListItem } from "@/types/note"
import { Avatars } from "@/components/people/person-avatar"
import { MeetImportStatus } from "./meet-import-status"
import { MeetingsTab } from "./meetings-tab"

/**
 * NOT-22: All notes | Meetings | To review — kept in the URL. Meetings is the
 * default (/notes); All notes is ?tab=all, To review ?tab=review. The old
 * ?tab=meetings still works.
 */
export type NotesTab = "all" | "meetings" | "review"
export function notesTabOf(value: string | null): NotesTab {
  return value === "all" || value === "review" ? value : "meetings"
}
export const notesTabHref = (tab: NotesTab) => (tab === "meetings" ? "/notes" : `/notes?tab=${tab}`)

// ─── helpers ────────────────────────────────────────────────────────────────

/** Title match, here; body and comment matches come from the server (`serverHits`). */
function matchesSearch(note: NoteListItem, q: string, serverHits: Set<string>): boolean {
  if (serverHits.has(note.id)) return true
  return normalizeSearch(note.title).includes(normalizeSearch(q))
}

/** Semantic-only hits below this similarity are too loose to filter a list by. */
const MIN_SEMANTIC_SIMILARITY = 0.45
const SEARCH_DEBOUNCE_MS = 300
const EMPTY_HITS: Set<string> = new Set()

/**
 * Body / comment / Meet-notes search on the server (GET /api/notes/search,
 * hybrid), debounced. Returns the ids of the matching notes.
 */
function useServerNoteSearch(query: string, includeAgent: boolean): Set<string> {
  const [hits, setHits] = useState<{ q: string; ids: Set<string> }>(() => ({ q: "", ids: new Set() }))
  const q = query.trim()
  useEffect(() => {
    if (q.length < 2) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q, limit: "50", lite: "1", ...(includeAgent && { source: "all" }) })
      fetch(`/api/notes/search?${params}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { results: { id: string; matchedBy?: string[]; similarity?: number }[] } | null) => {
          if (!data) return
          setHits({
            q,
            ids: new Set(data.results
              .filter((r) => r.matchedBy?.includes("keyword") || (r.similarity ?? 0) >= MIN_SEMANTIC_SIMILARITY)
              .map((r) => r.id)),
          })
        })
        .catch(() => {})
    }, SEARCH_DEBOUNCE_MS)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [q, includeAgent])
  // Hits of an older query don't apply (title matches show meanwhile).
  return hits.q === q ? hits.ids : EMPTY_HITS
}

function fmtDate(dateStr: string | null | undefined): string {
  if (!dateStr) return ""
  const d = new Date(dateStr.includes("T") ? dateStr : dateStr + "T00:00:00")
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short" })
}

function byDateDesc(a: NoteListItem, b: NoteListItem) {
  return (b.date ? new Date(b.date).getTime() : 0) - (a.date ? new Date(a.date).getTime() : 0)
}

// ─── main component ──────────────────────────────────────────────────────────

export function NotesList() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const tab = notesTabOf(searchParams.get("tab"))
  const setTab = (next: NotesTab) => router.replace(notesTabHref(next), { scroll: false })
  const [search, setSearch] = useState("")
  const [projectFilter, setProjectFilter] = useState("")
  const [personFilter, setPersonFilter] = useState("")
  const [personSearch, setPersonSearch] = useState("")
  const [personDropdownOpen, setPersonDropdownOpen] = useState(false)
  const personRef = useRef<HTMLDivElement>(null)
  const [dateFrom, setDateFrom] = useState("")
  const [dateTo, setDateTo] = useState("")
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [showAgentNotes, setShowAgentNotes] = useState(false)

  const serverFilters = useMemo(
    () => ({
      projectId: projectFilter || undefined,
      personId: personFilter || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      source: showAgentNotes ? "all" : "human",
    }),
    [projectFilter, personFilter, dateFrom, dateTo, showAgentNotes]
  )

  // Active notes up front; the archived ones only once their section is opened.
  const { notes, loading, createNote, refetch } = useNotes("active", serverFilters)
  const archivedNotes = useNotes("archived", serverFilters, { enabled: archivedOpen })
  const unarchive = useCallback(async (id: string) => {
    if (await archivedNotes.unarchiveNote(id)) refetch()
  }, [archivedNotes, refetch])
  const projects = useProjects()
  const people = usePeople()

  // People combobox: active (have notes) first, then google-only last; filtered by search
  const activePeople = useMemo(() => people.filter((p) => p.noteCount > 0).sort((a, b) => a.name.localeCompare(b.name)), [people])
  const otherPeople = useMemo(() =>
    people.filter((p) => p.noteCount === 0).sort((a, b) => {
      if (a.importedFromGoogle !== b.importedFromGoogle) return a.importedFromGoogle ? 1 : -1
      return a.name.localeCompare(b.name)
    }), [people])
  const activeFiltered = useMemo(() =>
    activePeople.filter((p) => !personSearch || normalizeSearch(p.name).includes(normalizeSearch(personSearch))), [activePeople, personSearch])
  const otherFiltered = useMemo(() =>
    otherPeople.filter((p) => !personSearch || normalizeSearch(p.name).includes(normalizeSearch(personSearch))), [otherPeople, personSearch])
  const selectedPersonName = useMemo(() => people.find((p) => p.id === personFilter)?.name ?? "", [people, personFilter])
  const [noteDialogOpen, setNoteDialogOpen] = useState(false)
  const [agendaDialogOpen, setAgendaDialogOpen] = useState(false)
  const serverHits = useServerNoteSearch(search, showAgentNotes)
  const filtered = useMemo(() => {
    if (!search.trim()) return notes
    return notes.filter((n) => matchesSearch(n, search, serverHits))
  }, [notes, search, serverHits])

  // Notes the Meet import created on its own wait here until the user saves them.
  const toReview = useMemo(() => filtered.filter((n) => n.needsReview && !n.archivedAt).sort(byDateDesc), [filtered])
  const agendas = useMemo(() => filtered.filter((n) => n.isDraft && !n.archivedAt && !n.needsReview).sort(byDateDesc), [filtered])
  const published = useMemo(() => filtered.filter((n) => !n.isDraft && !n.archivedAt && !n.needsReview).sort(byDateDesc), [filtered])
  const archived = useMemo(() => {
    const list = search.trim() ? archivedNotes.notes.filter((n) => matchesSearch(n, search, serverHits)) : archivedNotes.notes
    return [...list].sort(byDateDesc)
  }, [archivedNotes.notes, search, serverHits])
  // Until the section is opened we don't know how many there are.
  const archivedLabel = archivedNotes.loaded ? `Archived (${archived.length})` : "Archived"
  const showArchivedSection = !archivedNotes.loaded || archived.length > 0

  const recents = useMemo(() => {
    return [...filtered]
      .filter((n) => !n.archivedAt && !n.isDraft && !n.needsReview)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 8)
  }, [filtered])

  const hasActiveFilters = !!(search || projectFilter || personFilter || dateFrom || dateTo)
  const showGrouped = !hasActiveFilters

  const handleCreate = async (data: NoteFormData) => {
    const note = await createNote(data)
    setNoteDialogOpen(false)
    setAgendaDialogOpen(false)
    if (note) router.push(`/notes/${note.id}?new=1`)
  }

  const clearFilters = useCallback(() => {
    setSearch("")
    setProjectFilter("")
    setPersonFilter("")
    setDateFrom("")
    setDateTo("")
  }, [])

  const notesLoading = loading && tab !== "meetings"

  return (
    <div className="flex h-full flex-col">
      {/* ── Header ─────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 md:px-6">
        <h1 className="page-title text-[1.75rem] font-medium tracking-tight leading-none">Notes</h1>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAgendaDialogOpen(true)}>
            <PencilLine className="mr-1.5 h-3.5 w-3.5" />
            New Agenda
          </Button>
          <Button size="sm" onClick={() => setNoteDialogOpen(true)} className="shadow-[0_1px_2px_rgba(99,102,241,0.30),_0_4px_12px_rgba(99,102,241,0.20)] hover:shadow-[0_2px_4px_rgba(99,102,241,0.35),_0_6px_16px_rgba(99,102,241,0.25)] hover:-translate-y-px transition-all duration-150">
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            New Note
          </Button>
        </div>
      </div>

      {/* ── Tabs (NOT-22) ───────────────────────────────────── */}
      <div role="tablist" aria-label="Notes views" className="flex gap-1 border-b px-4 md:px-6">
        {([
          { value: "meetings", label: "Meetings" },
          { value: "all", label: "All notes" },
          { value: "review", label: toReview.length > 0 ? `To review · ${toReview.length}` : "To review" },
        ] as { value: NotesTab; label: string }[]).map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={tab === t.value}
            onClick={() => setTab(t.value)}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors",
              tab === t.value ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "meetings" ? (
        <div className="flex-1 overflow-auto p-4 md:p-6">
          <MeetingsTab />
        </div>
      ) : notesLoading ? (
        <div className="flex items-center justify-center p-12 text-muted-foreground">Loading notes...</div>
      ) : (<>
      {/* ── Filter bar ─────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5 md:px-6 bg-muted/30">
        <div className="relative min-w-0 flex-1 basis-full sm:basis-auto sm:min-w-[180px] max-w-xs">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title, content, comments..."
            className="pl-8 h-8 text-sm"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className={cn(
            "h-8 rounded-md border border-input bg-background px-2.5 text-sm transition-colors",
            projectFilter ? "text-foreground" : "text-muted-foreground"
          )}
        >
          <option value="">All projects</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>

        {/* People combobox with search + priority grouping */}
        <div ref={personRef} className="relative">
          <button
            type="button"
            onClick={() => setPersonDropdownOpen((v) => !v)}
            onBlur={() => setTimeout(() => { setPersonDropdownOpen(false); setPersonSearch("") }, 150)}
            className={cn(
              "h-8 min-w-[140px] rounded-md border border-input bg-background px-2.5 text-sm flex items-center gap-1.5 transition-colors",
              personFilter ? "text-foreground" : "text-muted-foreground"
            )}
          >
            <span className="flex-1 text-left truncate">{selectedPersonName || "All people"}</span>
            <ChevronDown className="h-3 w-3 shrink-0 opacity-40" />
          </button>

          {personDropdownOpen && (
            <div className="absolute z-50 mt-1 left-0 w-[220px] rounded-md border bg-popover shadow-md">
              {/* Search input */}
              <div className="p-1.5 border-b">
                <div className="relative">
                  <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground pointer-events-none" />
                  <input
                    autoFocus
                    value={personSearch}
                    onChange={(e) => setPersonSearch(e.target.value)}
                    onBlur={() => setTimeout(() => { setPersonDropdownOpen(false); setPersonSearch("") }, 150)}
                    placeholder="Search people..."
                    className="w-full h-7 pl-6 pr-2 text-sm bg-transparent outline-none placeholder:text-muted-foreground"
                  />
                </div>
              </div>
              <div className="max-h-[240px] overflow-y-auto py-1">
                {/* All people option */}
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { setPersonFilter(""); setPersonDropdownOpen(false); setPersonSearch("") }}
                  className={cn("w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent transition-colors", !personFilter && "font-medium")}
                >
                  {!personFilter && <Check className="h-3 w-3 text-primary shrink-0" />}
                  <span className={cn(!personFilter ? "ml-0" : "ml-5")}>All people</span>
                </button>

                {/* Active contacts — have notes */}
                {activeFiltered.length > 0 && (
                  <>
                    <div className="px-3 pt-2 pb-0.5 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold border-t mt-1">
                      Active
                    </div>
                    {activeFiltered.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => { setPersonFilter(p.id); setPersonDropdownOpen(false); setPersonSearch("") }}
                        className={cn("w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent transition-colors", personFilter === p.id && "font-medium")}
                      >
                        {personFilter === p.id
                          ? <Check className="h-3 w-3 text-primary shrink-0" />
                          : <span className="h-3 w-3 shrink-0" />}
                        {p.name}
                      </button>
                    ))}
                  </>
                )}

                {/* Other contacts — no notes yet */}
                {otherFiltered.length > 0 && (
                  <>
                    <div className="px-3 pt-2 pb-0.5 text-[10px] uppercase tracking-wider text-muted-foreground font-semibold border-t mt-1">
                      Contacts
                    </div>
                    {otherFiltered.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => { setPersonFilter(p.id); setPersonDropdownOpen(false); setPersonSearch("") }}
                        className={cn("w-full flex items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent transition-colors", personFilter === p.id && "font-medium")}
                      >
                        {personFilter === p.id
                          ? <Check className="h-3 w-3 text-primary shrink-0" />
                          : <span className="h-3 w-3 shrink-0" />}
                        {p.name}
                      </button>
                    ))}
                  </>
                )}

                {activeFiltered.length === 0 && otherFiltered.length === 0 && (
                  <p className="px-3 py-2 text-sm text-muted-foreground">No results.</p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <DateInput
            value={dateFrom}
            onChange={setDateFrom}
            className="h-8 text-sm w-36"
            title="From"
          />
          <span className="text-xs text-muted-foreground">–</span>
          <DateInput
            value={dateTo}
            onChange={setDateTo}
            min={dateFrom || undefined}
            className="h-8 text-sm w-36"
            title="To"
          />
        </div>

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" className="h-8 text-xs text-muted-foreground" onClick={clearFilters}>
            <X className="mr-1 h-3 w-3" />
            Clear
          </Button>
        )}

        <div className="ml-auto" />

        <button
          type="button"
          onClick={() => setShowAgentNotes((v) => !v)}
          title={showAgentNotes ? "Showing all notes" : "Show AI agent notes"}
          className={cn(
            "flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
            showAgentNotes
              ? "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-950/30 dark:text-violet-400"
              : "border-input text-muted-foreground hover:bg-muted/50"
          )}
        >
          <Bot className="h-3.5 w-3.5" />
          AI
        </button>
      </div>

      {/* ── Content ────────────────────────────────────────── */}
      <div className="flex-1 overflow-auto p-4 md:p-6">
        {tab === "review" ? (
          /* ── To review — meetings imported from Google Meet, waiting to be saved ── */
          <section>
            <MeetImportStatus onImported={refetch} />
            {toReview.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-3 py-12 text-muted-foreground">
                <Inbox className="h-10 w-10 opacity-30" />
                <p className="text-sm">{hasActiveFilters ? "No imported notes match your search." : "Nothing to review. Imported meetings wait here until you save them."}</p>
              </div>
            ) : (
              <NoteGrid>
                {toReview.map((note) => (
                  <NoteCard
                    key={note.id}
                    note={note}
                    showProject
                    onClick={() => router.push(`/notes/${note.id}`)}
                  />
                ))}
              </NoteGrid>
            )}
          </section>
        ) : (<>
        {filtered.every((n) => n.needsReview) && (
          <div className="flex flex-col items-center justify-center gap-4 py-12 text-muted-foreground">
            <FileText className="h-12 w-12 opacity-30" />
            <p className="text-sm">
              {hasActiveFilters
                ? "No notes match your search."
                : "No notes yet. Create your first agenda or note."}
            </p>
            {hasActiveFilters && (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>
        )}

        {showGrouped ? (
          /* ── Grouped view (default, no filters) ── */
          <div className="space-y-8">
            {/* 1. Agendas */}
            {agendas.length > 0 && (
              <section>
                <SectionHeading amber icon={<PencilLine className="h-3.5 w-3.5" />}>
                  Agendas
                </SectionHeading>
                <NoteGrid>
                  {agendas.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      isAgenda
                      isAgent={note.source === "agent"}
                      showProject
                      onClick={() => router.push(`/notes/${note.id}`)}
                    />
                  ))}
                </NoteGrid>
              </section>
            )}

            {/* 2. Recents (published only) */}
            {recents.length > 0 && (
              <section>
                <SectionHeading icon={<Clock className="h-3.5 w-3.5" />}>
                  Recents
                </SectionHeading>
                <NoteGrid>
                  {recents.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      isAgent={note.source === "agent"}
                      showProject
                      onClick={() => router.push(`/notes/${note.id}`)}
                    />
                  ))}
                </NoteGrid>
              </section>
            )}

            {/* 3. Archived — accordion, collapsed by default; loaded on open */}
            {showArchivedSection && (
              <section>
                <button
                  type="button"
                  onClick={() => setArchivedOpen((v) => !v)}
                  className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {archivedLabel}
                  <ChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-200", archivedOpen && "rotate-90")} />
                </button>
                {archivedOpen && !archivedNotes.loaded && (
                  <p className="text-xs text-muted-foreground">Loading...</p>
                )}
                {archivedOpen && (
                  <div className="flex flex-col gap-1">
                    {archived.map((note) => (
                      <div key={note.id} className="flex items-center justify-between gap-2 py-1 px-1 rounded hover:bg-muted/50 transition-colors">
                        <button
                          onClick={() => router.push(`/notes/${note.id}`)}
                          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors text-left min-w-0"
                        >
                          <span className="shrink-0 text-[11px] tabular-nums">{fmtDate(note.date)}</span>
                          <span className="truncate">{note.title}</span>
                          <McpBadge record={note} />
                          {note.projects.length > 0 && (
                            <span className="shrink-0 text-[10px] text-muted-foreground/60">{note.projects[0].project.name}</span>
                          )}
                        </button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 text-[10px] px-2 shrink-0 text-muted-foreground"
                          onClick={() => unarchive(note.id)}
                        >
                          Unarchive
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        ) : (
          /* ── Flat grid (filters active) ── */
          <div className="space-y-8">
            {agendas.length > 0 && (
              <section>
                <SectionHeading amber icon={<PencilLine className="h-3.5 w-3.5" />}>
                  Agendas ({agendas.length})
                </SectionHeading>
                <NoteGrid>
                  {agendas.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      isAgenda
                      isAgent={note.source === "agent"}
                      showProject
                      onClick={() => router.push(`/notes/${note.id}`)}
                    />
                  ))}
                </NoteGrid>
              </section>
            )}

            {published.length > 0 && (
              <section>
                {agendas.length > 0 && (
                  <SectionHeading>Notes ({published.length})</SectionHeading>
                )}
                <NoteGrid>
                  {published.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      isAgent={note.source === "agent"}
                      showProject
                      onClick={() => router.push(`/notes/${note.id}`)}
                    />
                  ))}
                </NoteGrid>
              </section>
            )}

            {showArchivedSection && (
              <section>
                <button
                  type="button"
                  onClick={() => setArchivedOpen((v) => !v)}
                  className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Archive className="h-3.5 w-3.5" />
                  {archivedLabel}
                  <ChevronRight className={cn("h-3.5 w-3.5 transition-transform duration-200", archivedOpen && "rotate-90")} />
                </button>
                {archivedOpen && (
                <NoteGrid>
                  {archived.map((note) => (
                    <NoteCard
                      key={note.id}
                      note={note}
                      isAgent={note.source === "agent"}
                      showProject
                      onClick={() => router.push(`/notes/${note.id}`)}
                      onUnarchive={() => unarchive(note.id)}
                    />
                  ))}
                </NoteGrid>
                )}
              </section>
            )}
          </div>
        )}
        </>)}
      </div>
      </>)}

      <NoteFormDialog
        open={noteDialogOpen}
        mode="note"
        existingDrafts={agendas}
        onClose={() => setNoteDialogOpen(false)}
        onSave={handleCreate}
        projects={projects}
        people={people}
      />
      <NoteFormDialog
        open={agendaDialogOpen}
        mode="draft"
        existingDrafts={agendas}
        onClose={() => setAgendaDialogOpen(false)}
        onSave={handleCreate}
        projects={projects}
        people={people}
      />
    </div>
  )
}

// ─── sub-components ──────────────────────────────────────────────────────────

function SectionHeading({
  children,
  amber = false,
  icon,
}: {
  children: React.ReactNode
  amber?: boolean
  icon?: React.ReactNode
}) {
  return (
    <h2
      className={cn(
        "mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider",
        amber ? "text-amber-600 dark:text-amber-500" : "text-muted-foreground"
      )}
    >
      {icon}
      {children}
    </h2>
  )
}

function NoteGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {children}
    </div>
  )
}

function NoteCard({
  note,
  onClick,
  onUnarchive,
  isAgenda = false,
  isAgent = false,
  showProject = false,
}: {
  note: NoteListItem
  onClick: () => void
  onUnarchive?: () => void
  isAgenda?: boolean
  isAgent?: boolean
  showProject?: boolean
}) {
  const dateStr = fmtDate(note.date)

  return (
    <div
      onClick={onClick}
      className={cn(
        "group cursor-pointer rounded-lg border bg-card p-3 transition-colors hover:bg-accent/40",
        isAgenda &&
          "border-amber-200 bg-amber-50/50 dark:border-amber-800/60 dark:bg-amber-950/20 hover:bg-amber-50 dark:hover:bg-amber-950/30",
        isAgent &&
          "border-violet-200 bg-violet-50/50 dark:border-violet-800/60 dark:bg-violet-950/20 hover:bg-violet-50 dark:hover:bg-violet-950/30"
      )}
    >
      {/* Row 1: date + project + agent badge */}
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              "shrink-0 text-[11px] font-medium tabular-nums",
              isAgenda ? "text-amber-600 dark:text-amber-400" : "text-primary/70"
            )}
          >
            {dateStr || "No date"}
          </span>
          {isAgent && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-violet-100 px-1.5 py-0.5 text-[9px] font-medium text-violet-700 dark:bg-violet-900/40 dark:text-violet-400">
              <Bot className="h-2.5 w-2.5" />
              AI
            </span>
          )}
          {(note._count?.meetingRecords ?? 0) > 0 && (
            <span title="Has Google Meet notes" className="text-muted-foreground/70">
              <Video className="h-3 w-3" />
            </span>
          )}
        </div>
        {showProject && note.projects.length > 0 && (
          <span className="truncate text-[10px] text-muted-foreground">
            {note.projects[0].project.name}
          </span>
        )}
      </div>

      {/* Row 2: title */}
      <p className="mb-2 line-clamp-2 text-sm font-medium leading-snug">{note.title} <McpBadge record={note} className="ml-1" /></p>

      {/* Row 3: people (TSK-14 avatars) */}
      {note.people.length > 0 && <Avatars people={note.people.map((p) => p.person)} max={4} size={18} />}

      {onUnarchive && (
        <Button
          size="sm"
          variant="outline"
          className="mt-2 h-6 text-[10px] px-2"
          onClick={(e) => {
            e.stopPropagation()
            onUnarchive()
          }}
        >
          Unarchive
        </Button>
      )}
    </div>
  )
}
