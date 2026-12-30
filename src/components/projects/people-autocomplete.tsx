"use client"

import { useState, useRef, useEffect, useCallback } from "react"
import { X, Search, UserPlus, Loader2, User } from "lucide-react"
import { cn, normalizeSearch } from "@/lib/utils"

export interface PersonOption {
  id: string
  name: string
  email?: string | null
  threeLetterCode: string
  avatarUrl?: string | null
}

interface Props {
  selectedPeople: PersonOption[]
  onPeopleChange: (people: PersonOption[]) => void
  placeholder?: string
  disabled?: boolean
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function PeopleAutocompleteField({
  selectedPeople,
  onPeopleChange,
  placeholder = "Add people by name or email…",
  disabled = false,
}: Props) {
  const [query, setQuery] = useState("")
  const [allPeople, setAllPeople] = useState<PersonOption[]>([])
  const [open, setOpen] = useState(false)
  const [searching] = useState(false)
  const [creating, setCreating] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const dropdownRef = useRef<HTMLDivElement>(null)

  const selectedIds = new Set(selectedPeople.map((p) => p.id))

  // Load all people once on mount (client-side filtering for accent support)
  useEffect(() => {
    fetch("/api/people")
      .then((r) => r.ok ? r.json() : [])
      .then((data: PersonOption[]) => setAllPeople(data))
      .catch(() => {})
  }, [])

  const options = query.trim()
    ? allPeople.filter(
        (p) => !selectedIds.has(p.id) &&
          (normalizeSearch(p.name).includes(normalizeSearch(query)) ||
           (p.email && normalizeSearch(p.email).includes(normalizeSearch(query))))
      )
    : []

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        inputRef.current  && !inputRef.current.contains(e.target as Node)
      ) {
        setOpen(false)
      }
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  const addPerson = (person: PersonOption) => {
    onPeopleChange([...selectedPeople, person])
    setQuery("")
    setOpen(false)
    inputRef.current?.focus()
  }

  const removePerson = (id: string) => {
    onPeopleChange(selectedPeople.filter((p) => p.id !== id))
  }

  const handleCreateFromEmail = async () => {
    const email = query.trim()
    if (!EMAIL_RE.test(email)) return
    setCreating(true)
    try {
      const res = await fetch("/api/people/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      })
      if (res.ok) {
        const person: PersonOption = await res.json()
        addPerson(person)
      }
    } finally {
      setCreating(false)
    }
  }

  const isEmail = EMAIL_RE.test(query.trim())
  const noResults = options.length === 0 && query.trim().length > 0

  return (
    <div className="space-y-2">
      {/* Selected chips */}
      {selectedPeople.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedPeople.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1 rounded-full bg-primary/10 text-primary px-2 py-0.5 text-xs font-medium"
            >
              <User className="h-2.5 w-2.5 shrink-0" />
              {p.name}
              {!disabled && (
                <button
                  type="button"
                  onClick={() => removePerson(p.id)}
                  className="ml-0.5 rounded-full hover:bg-primary/20 p-0.5 transition-colors"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Input + dropdown */}
      {!disabled && (
        <div className="relative">
          <div className="flex items-center gap-1.5 rounded-md border border-input bg-background px-2.5 py-1.5 text-sm focus-within:ring-1 focus-within:ring-ring">
            {creating ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
            ) : (
              <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            )}
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setOpen(e.target.value.trim().length > 0) }}
              onFocus={() => { if (query.trim()) setOpen(true) }}
              placeholder={placeholder}
              disabled={creating}
              className="flex-1 bg-transparent outline-none placeholder:text-muted-foreground/60 text-sm"
            />
          </div>

          {/* Dropdown */}
          {open && (
            <div
              ref={dropdownRef}
              className="absolute z-50 mt-1 w-full rounded-md border border-border bg-popover shadow-md"
            >
              {searching && (
                <div className="flex items-center gap-2 px-3 py-2.5 text-sm text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Searching…
                </div>
              )}

              {!searching && options.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); addPerson(p) }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-accent transition-colors"
                >
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                    {p.threeLetterCode.slice(0, 2)}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    {p.email && (
                      <div className="truncate text-[11px] text-muted-foreground">{p.email}</div>
                    )}
                  </div>
                </button>
              ))}

              {noResults && !isEmail && (
                <div className="px-3 py-2.5 text-sm text-muted-foreground">No contacts found</div>
              )}

              {noResults && isEmail && (
                <>
                  <div className="px-3 py-2 text-xs text-muted-foreground border-b">No contact found</div>
                  <button
                    type="button"
                    onMouseDown={(e) => { e.preventDefault(); handleCreateFromEmail() }}
                    className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm hover:bg-accent transition-colors text-primary"
                  >
                    <UserPlus className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Create person from <span className="font-medium">{query.trim()}</span>
                    </span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
