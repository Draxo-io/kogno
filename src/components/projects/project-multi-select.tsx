"use client"

import { openNewProjectDialog } from "@/components/projects/new-project-dialog"
import { useMemo, useState } from "react"
import { Search, X, Plus, Loader2 } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { normalizeSearch } from "@/lib/utils"

export interface ProjectPickerOption {
  id: string
  name: string
  hasChildren?: boolean
  isFavorite?: boolean
  personIds?: string[]
}

interface ProjectMultiSelectProps {
  projects: ProjectPickerOption[]
  value: string[]
  onChange: (projectIds: string[]) => void
  /** Called with a project created from the search box, so the caller can add it to its list. */
  onProjectCreated?: (project: ProjectPickerOption) => void
  label?: string
}

// The project picker used by tasks and routines: several projects at a time,
// only leaf projects are pickable, and a project can be created straight from
// the search box ("Parent › Child" creates a sub-project).
export function ProjectMultiSelect({ projects, value, onChange, onProjectCreated, label = "Projects" }: ProjectMultiSelectProps) {
  const [search, setSearch] = useState("")
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)

  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((p) => p !== id) : [...value, id])

  const queryMatchesExact = useMemo(() => {
    const q = normalizeSearch(search.trim())
    return !q || projects.some((p) => normalizeSearch(p.name) === q)
  }, [projects, search])

  const createAndSelect = async () => {
    const raw = search.trim()
    if (!raw) return
    setCreating(true)
    try {
      // Subproject syntax: "Parent > Child" or "Parent › Child"
      const separatorMatch = raw.match(/^(.+?)\s*[>›]\s*(.+)$/)
      let body: { name: string; parentId?: string }
      let displayName: string

      if (separatorMatch) {
        const parentName = separatorMatch[1].trim()
        const childName = separatorMatch[2].trim()
        const parentProject =
          projects.find((p) => p.hasChildren && normalizeSearch(p.name) === normalizeSearch(parentName)) ??
          projects.find((p) => normalizeSearch(p.name) === normalizeSearch(parentName))
        if (parentProject) {
          body = { name: childName, parentId: parentProject.id }
          displayName = `${parentProject.name} › ${childName}`
        } else {
          body = { name: raw }
          displayName = raw
        }
      } else {
        body = { name: raw }
        displayName = raw
      }

      // UNI-09: the full dialog, with "Where do the files live?".
      const created = await openNewProjectDialog(body)
      if (created) {
        const parentName = created.parentId ? projects.find((p) => p.id === created.parentId)?.name : null
        displayName = parentName ? `${parentName} › ${created.name}` : created.name
        const option: ProjectPickerOption = { id: created.id, name: displayName, hasChildren: false }
        onProjectCreated?.(option)
        onChange([...value, created.id])
        setSearch("")
        setOpen(false)
      }
    } finally {
      setCreating(false)
    }
  }

  const pickable = projects.filter((p) => !p.hasChildren)
  const selectedChips = value
    .map((id) => pickable.find((p) => p.id === id))
    .filter(Boolean) as ProjectPickerOption[]
  const query = normalizeSearch(search.trim())
  const searchResults = query
    ? pickable.filter((p) => !value.includes(p.id) && normalizeSearch(p.name).includes(query))
    : []
  const showCreate = !!search.trim() && !queryMatchesExact

  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      {selectedChips.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selectedChips.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => toggle(p.id)}
              className="inline-flex items-center gap-1 rounded-full border border-primary bg-primary px-2.5 py-0.5 text-xs text-primary-foreground hover:bg-primary/90 transition-colors"
            >
              {p.name}
              <X className="h-2.5 w-2.5 opacity-70" />
            </button>
          ))}
        </div>
      )}
      <div className="relative">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => { setSearch(e.target.value); setOpen(true) }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            placeholder="Search or create project…"
            className="pl-8 h-8 text-sm"
            autoComplete="off"
          />
          {search && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { setSearch(""); setOpen(false) }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
        {open && (searchResults.length > 0 || showCreate) && (
          <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover shadow-md max-h-48 overflow-auto">
            {searchResults.map((p) => (
              <button
                key={p.id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => { toggle(p.id); setSearch(""); setOpen(false) }}
                className="w-full px-3 py-2 text-left text-sm hover:bg-accent transition-colors"
              >
                {p.name}
              </button>
            ))}
            {showCreate && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={createAndSelect}
                disabled={creating}
                className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-accent text-left text-primary font-medium border-t"
              >
                {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Create &ldquo;{search.trim()}&rdquo;
              </button>
            )}
          </div>
        )}
      </div>
      {search.includes(">") || search.includes("›") ? (
        <p className="text-xs text-muted-foreground">
          Use <span className="font-mono">Parent › Child</span> to create a sub-project
        </p>
      ) : null}
    </div>
  )
}
