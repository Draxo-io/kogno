"use client"

import { openNewProjectDialog } from "@/components/projects/new-project-dialog"
import { useProjects } from "@/hooks/use-projects"
import { completeParent, matchProjects, namesExistingProject, newProjectBody } from "@/lib/project-input"
import { useMemo, useState, useSyncExternalStore } from "react"
import { Loader2, Plus, Search, X } from "lucide-react"
import { PersonOptionLabel } from "@/components/people/person-option-label"
import { rankPeople } from "@/lib/person-hint"
import { cn, normalizeSearch } from "@/lib/utils"
import { classifyContactInput } from "@/lib/contact-input"
import { PersonAvatar } from "./task-bits"

// Pickers used by the task and follow-up dialogs (TSK-13 property rows).

export interface PickerProject {
  id: string
  name: string
  hasChildren?: boolean
  isFavorite?: boolean
  personIds?: string[]
}

export interface PickerPerson {
  id: string
  name: string
  threeLetterCode: string
  avatarUrl?: string | null
  email?: string | null
  phone?: string | null
  company?: string | null
  possibleDuplicate?: boolean
  _count?: { notes?: number; tasks?: number; projects?: number }
}

function SearchBox({ value, onChange, onFocus, onBlur, placeholder, onEnter, onTab, autoFocus }: {
  value: string; onChange: (v: string) => void; onFocus?: () => void; onBlur?: () => void; placeholder: string; onEnter?: () => void
  /** Returns the completed text, or null to let Tab move focus as usual. */
  onTab?: () => string | null; autoFocus?: boolean
}) {
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--ink-faint)]" />
      <input
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) { e.preventDefault(); onEnter() }
          if (e.key === "Tab" && !e.shiftKey && onTab) {
            const next = onTab()
            if (next !== null) { e.preventDefault(); onChange(next) }
          }
        }}
        placeholder={placeholder}
        className="h-7 w-full rounded-md border border-[var(--shell-line-strong)] bg-transparent pl-6 pr-6 text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-faint)] focus:border-[var(--brand)]"
      />
      {value && (
        <button type="button" aria-label="Clear" onMouseDown={(e) => e.preventDefault()} onClick={() => onChange("")} className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--ink-faint)] hover:text-[var(--ink)]">
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}

/** Project chips + search; "Parent › Child" creates a sub-project. */
export function ProjectPicker({ projects, selected, onChange }: { projects: PickerProject[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const [created, setCreated] = useState<PickerProject[]>([])
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  // The shared list too: a project created in another dialog on this page
  // (or a moment ago in this one) is found instead of created again.
  const shared = useProjects()
  const all = useMemo(() => {
    const seen = new Set<string>()
    return [...projects, ...shared, ...created].filter((p) => !seen.has(p.id) && !!seen.add(p.id))
  }, [created, projects, shared])
  const pickable = all.filter((p) => !p.hasChildren)
  const chips = selected.map((id) => all.find((p) => p.id === id)).filter(Boolean) as PickerProject[]
  const results = matchProjects(query, pickable).filter((p) => !selected.includes(p.id)).slice(0, 8)
  const exact = namesExistingProject(query, all)
  const [adding, setAdding] = useState(false)

  const create = async () => {
    const raw = query.trim()
    if (!raw || creating) return
    setCreating(true)
    try {
      const body = newProjectBody(raw, all)
      let label = raw
      // UNI-09: the full dialog, with "Where do the files live?".
      const p = await openNewProjectDialog(body)
      if (p) {
        const parentName = p.parentId ? all.find((x) => x.id === p.parentId)?.name : null
        label = parentName ? `${parentName} › ${p.name}` : p.name
        setCreated((prev) => [{ id: p.id, name: label }, ...prev])
        onChange([...selected, p.id])
        setQuery("")
        setOpen(false)
      }
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {chips.map((p) => (
          <button key={p.id} type="button" onClick={() => onChange(selected.filter((id) => id !== p.id))}
            className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--chip-solid)] px-2 py-[2px] text-[12px] text-[var(--ink-soft)] hover:bg-[var(--shell-pressed)]">
            {p.name}<X className="h-2.5 w-2.5 opacity-60" />
          </button>
        ))}
        {!adding && (
          <button type="button" aria-label="Add project" onClick={() => setAdding(true)} className="rounded px-1 text-[13px] text-[var(--ink-faint)] hover:text-[var(--ink)]">＋</button>
        )}
      </div>
      {adding && (
        <div className="relative">
          <SearchBox autoFocus value={query} onChange={(v) => { setQuery(v); setOpen(true) }} onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => { setOpen(false); if (!query) setAdding(false) }, 150)}
            onTab={() => completeParent(query, all)}
            placeholder="Search or create project… (Tab completes the group)" onEnter={() => (results[0] ? (onChange([...selected, results[0].id]), setQuery("")) : !exact && create())} />
          {open && (results.length > 0 || (!exact && query.trim())) && (
            <div className="absolute z-50 mt-1 max-h-48 w-full overflow-auto rounded-md border bg-popover shadow-md">
              {results.map((p) => (
                <button key={p.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange([...selected, p.id]); setQuery(""); setOpen(false) }}
                  className="w-full px-3 py-1.5 text-left text-[13px] hover:bg-accent">{p.name}</button>
              ))}
              {!exact && query.trim() && (
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={create} disabled={creating}
                  className="flex w-full items-center gap-2 border-t px-3 py-1.5 text-left text-[13px] font-medium text-primary hover:bg-accent">
                  {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Create &ldquo;{query.trim()}&rdquo;
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── People created from a picker ──────────────────────────
// A person created inline isn't in the list the parent loaded yet, so every
// picker merges in the ones created in this session; chips and the
// "Who does it?" label find them straight away.

let createdPeople: PickerPerson[] = []
const createdListeners = new Set<() => void>()
function rememberCreated(p: PickerPerson) {
  if (createdPeople.some((c) => c.id === p.id)) return
  createdPeople = [p, ...createdPeople]
  createdListeners.forEach((l) => l())
}

/** The parent's people plus the ones created inline from any picker. */
export function useKnownPeople(people: PickerPerson[]): PickerPerson[] {
  const created = useSyncExternalStore(
    (cb) => { createdListeners.add(cb); return () => { createdListeners.delete(cb) } },
    () => createdPeople,
    () => createdPeople,
  )
  return useMemo(() => {
    if (created.length === 0) return people
    const ids = new Set(people.map((p) => p.id))
    return [...created.filter((c) => !ids.has(c.id)), ...people]
  }, [people, created])
}

type Candidate = { id: string; name: string; email: string | null }

/**
 * Creates a person from what was typed: an email or a phone goes into its own
 * field (the server derives a name from an email). The same email or phone
 * returns the existing contact; a similar name comes back as candidates.
 */
async function createPersonFromQuery(raw: string, force = false): Promise<
  { ok: true; person: PickerPerson } | { ok: false; candidates: Candidate[] } | { ok: false; error: string }
> {
  try {
    const res = await fetch(`/api/people${force ? "?force=1" : ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(classifyContactInput(raw)),
    })
    if (res.status === 409) {
      const body = await res.json().catch(() => ({}))
      return { ok: false, candidates: Array.isArray(body.candidates) ? body.candidates : [] }
    }
    if (!res.ok) return { ok: false, error: "Couldn't create the person. Try again." }
    const person = (await res.json()) as PickerPerson
    rememberCreated(person)
    return { ok: true, person }
  } catch {
    return { ok: false, error: "Couldn't create the person. Check your connection." }
  }
}

/** Search one person (Who does it? → "Other person…", or the people pickers). */
export function PersonSearch({ people, onPick, exclude = [], placeholder = "Search or create a person…", autoFocus, onDismiss, allowCreate = true }: {
  people: PickerPerson[]; onPick: (p: PickerPerson) => void; exclude?: string[]; placeholder?: string; autoFocus?: boolean; onDismiss?: () => void
  /** Offer "Create …" when nobody matches what was typed (default on). */
  allowCreate?: boolean
}) {
  const known = useKnownPeople(people)
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(!!autoFocus)
  const [creating, setCreating] = useState(false)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const typed = query.trim()
  const q = normalizeSearch(typed)
  const results = q
    ? rankPeople(known.filter((p) => !exclude.includes(p.id) && (
        normalizeSearch(p.name).includes(q) || (!!p.email && normalizeSearch(p.email).includes(q)) || (!!p.phone && p.phone.replace(/\D/g, "").includes(typed.replace(/\D/g, "") || "\u0000"))
      ))).slice(0, 8)
    : []
  const exactMatch = known.some((p) => normalizeSearch(p.name) === q || (!!p.email && p.email.toLowerCase() === typed.toLowerCase()))
  const showCreate = allowCreate && !!typed && !exactMatch

  const pick = (p: PickerPerson) => { onPick(p); setQuery(""); setOpen(false); setCandidates(null); setError(null) }

  const create = async (force = false) => {
    if (!typed || creating) return
    setCreating(true)
    setError(null)
    const res = await createPersonFromQuery(typed, force)
    setCreating(false)
    if (res.ok) pick(res.person)
    else if ("candidates" in res) setCandidates(res.candidates)
    else setError(res.error)
  }

  return (
    <div className="relative">
      <SearchBox autoFocus={autoFocus} value={query} onChange={(v) => { setQuery(v); setOpen(true); setCandidates(null); setError(null) }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => { setOpen(false); if (!query) onDismiss?.() }, 150)} placeholder={placeholder}
        onEnter={() => { if (results[0]) pick(results[0]); else if (showCreate) create() }} />
      {open && (results.length > 0 || showCreate || candidates || error) && (
        <div className="absolute z-50 mt-1 max-h-72 w-full overflow-auto rounded-md border bg-popover shadow-md">
          {results.map((p) => (
            <button key={p.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}
              className="w-full px-3 py-1.5 text-left text-sm hover:bg-accent">
              <PersonOptionLabel person={p} />
            </button>
          ))}
          {candidates ? (
            <>
              <div className="border-y border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                A similar contact already exists. Is it one of these?
              </div>
              {candidates.map((c) => (
                <button key={c.id} type="button" onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pick(known.find((p) => p.id === c.id) ?? { id: c.id, name: c.name, threeLetterCode: "", email: c.email })}
                  className="w-full px-3 py-1.5 text-left text-sm hover:bg-accent">
                  {c.name}{c.email && <span className="ml-1.5 text-xs text-muted-foreground">{c.email}</span>}
                </button>
              ))}
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => create(true)} disabled={creating}
                className="flex w-full items-center gap-2 border-t px-3 py-1.5 text-left text-sm font-medium text-primary hover:bg-accent">
                {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                No, create &ldquo;{typed}&rdquo; anyway
              </button>
            </>
          ) : showCreate && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => create()} disabled={creating}
              className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm font-medium text-primary hover:bg-accent", results.length > 0 && "border-t")}>
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Create &ldquo;{typed}&rdquo;
            </button>
          )}
          {error && <p className="px-3 py-1.5 text-xs text-destructive">{error}</p>}
        </div>
      )}
    </div>
  )
}

/** People involved: avatars + names, ＋ to add (TSK-14). */
export function PeoplePicker({ people, selected, onChange, exclude = [] }: { people: PickerPerson[]; selected: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
  const [adding, setAdding] = useState(false)
  const known = useKnownPeople(people)
  const chips = selected.map((id) => known.find((p) => p.id === id)).filter(Boolean) as PickerPerson[]
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {chips.map((p) => (
          <button key={p.id} type="button" title={`Remove ${p.name}`} onClick={() => onChange(selected.filter((id) => id !== p.id))}
            className="inline-flex items-center gap-1 rounded-full bg-[var(--chip-solid)] py-[1px] pl-[2px] pr-2 text-[12px] text-[var(--ink-soft)] hover:bg-[var(--shell-pressed)]">
            <PersonAvatar person={{ name: p.name, avatarUrl: p.avatarUrl ?? null }} size={16} className="ring-0" />
            {p.name.split(/\s+/)[0]}<X className="h-2.5 w-2.5 opacity-60" />
          </button>
        ))}
        {!adding && (
          <button type="button" aria-label="Add person" onClick={() => setAdding(true)} className={cn("rounded px-1 text-[13px] text-[var(--ink-faint)] hover:text-[var(--ink)]", chips.length === 0 && "text-[12.5px]")}>
            {chips.length === 0 ? "＋ Add" : "＋"}
          </button>
        )}
      </div>
      {adding && (
        <PersonSearch people={people} exclude={[...selected, ...exclude]} autoFocus onDismiss={() => setAdding(false)}
          onPick={(p) => { onChange([...selected, p.id]); setAdding(false) }} />
      )}
    </div>
  )
}
