"use client"

import { Avatar } from "./person-avatar"
import { McpBadge } from "@/components/ui/mcp-badge"
import { useState, useMemo, useRef } from "react"
import { useRouter } from "next/navigation"
import { Plus, Users, Search, X, Loader2, RefreshCw, ChevronDown, ChevronRight, CloudDownload, GitMerge } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { usePeopleList } from "@/hooks/use-people"
import { cn, normalizeSearch } from "@/lib/utils"
import type { PersonWithRelations } from "@/types/person"

type ArchiveFilter = "active" | "all" | "archived"

/** Photo, or two initials on a colour that is always the same for the person (TSK-14). */
function PersonAvatar({ person, size = "md" }: { person: PersonWithRelations; size?: "sm" | "md" | "lg" | "xl" }) {
  return <Avatar person={person} size={size === "sm" ? 32 : size === "lg" ? 56 : size === "xl" ? 64 : 40} ring={false} />
}

export { PersonAvatar }

function matchesPerson(p: PersonWithRelations, q: string): boolean {
  if (!q) return true
  const norm = normalizeSearch(q)
  return (
    normalizeSearch(p.name).includes(norm) ||
    normalizeSearch(p.email ?? "").includes(norm) ||
    normalizeSearch(p.phone ?? "").includes(norm) ||
    normalizeSearch(p.company ?? "").includes(norm) ||
    normalizeSearch(p.title ?? "").includes(norm) ||
    normalizeSearch(p.bio ?? "").includes(norm) ||
    (p.emails ?? []).some((e) => normalizeSearch(e.value).includes(norm)) ||
    (p.phones ?? []).some((ph) => normalizeSearch(ph.value).includes(norm))
  )
}

function isActive(p: PersonWithRelations): boolean {
  // Active = has at least one note or project linked, OR was created manually (not imported)
  return !p.importedFromGoogle || (p.notes?.length ?? 0) > 0 || (p.projects?.length ?? 0) > 0
}

function PersonCard({
  p,
  filter,
  onArchive,
  onUnarchive,
}: {
  p: PersonWithRelations
  filter: ArchiveFilter
  onArchive: (id: string) => void
  onUnarchive: (id: string) => void
}) {
  const router = useRouter()
  return (
    <Card
      className="cursor-pointer transition-colors hover:bg-accent/50"
      onClick={() => router.push(`/people/${p.id}`)}
    >
      <CardContent className="p-3">
        <div className="flex items-center gap-3">
          <PersonAvatar person={p} size="md" />
          <div className="flex-1 min-w-0">
            {p.archivedAt && (
              <div className="mb-0.5">
                <span className="text-[10px] text-muted-foreground bg-muted px-1.5 py-0.5 rounded">archived</span>
              </div>
            )}
            <p className="text-sm font-medium truncate">{p.name} <McpBadge record={p} className="ml-1" /></p>
            {(p.title || p.company) && (
              <p className="text-xs text-muted-foreground truncate">
                {p.title && p.company ? `${p.title} · ${p.company}` : p.title || p.company}
              </p>
            )}
            {p.email && <p className="text-xs text-muted-foreground truncate">{p.email}</p>}
          </div>
          <div onClick={(e) => e.stopPropagation()}>
            {p.archivedAt ? (
              <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => onUnarchive(p.id)}>
                Unarchive
              </Button>
            ) : filter === "active" ? (
              <Button size="sm" variant="ghost" className="h-7 text-xs shrink-0 text-muted-foreground hover:text-destructive" onClick={() => onArchive(p.id)}>
                Archive
              </Button>
            ) : null}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

function PeopleGrid({
  people,
  filter,
  onArchive,
  onUnarchive,
}: {
  people: PersonWithRelations[]
  filter: ArchiveFilter
  onArchive: (id: string) => void
  onUnarchive: (id: string) => void
}) {
  const grouped = useMemo(() => {
    const groups: { letter: string; people: typeof people }[] = []
    for (const p of people) {
      const letter = p.name.charAt(0).toUpperCase()
      const key = /[A-Z]/.test(letter) ? letter : "#"
      const existing = groups.find((g) => g.letter === key)
      if (existing) existing.people.push(p)
      else groups.push({ letter: key, people: [p] })
    }
    return groups
  }, [people])

  return (
    <div className="space-y-6">
      {grouped.map(({ letter, people: group }) => (
        <div key={letter}>
          <div id={`people-letter-${letter}`} className="flex items-center gap-2 mb-3 scroll-mt-4">
            <span className="text-xs font-semibold text-muted-foreground w-5">{letter}</span>
            <div className="flex-1 h-px bg-border" />
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {group.map((p) => (
              <PersonCard key={p.id} p={p} filter={filter} onArchive={onArchive} onUnarchive={onUnarchive} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export function PeopleList() {
  const router = useRouter()
  const [filter, setFilter] = useState<ArchiveFilter>("active")
  const [search, setSearch] = useState("")
  const { people, loading, createPerson, archivePerson, unarchivePerson, refetch: reload } = usePeopleList(filter)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({ name: "", email: "", phone: "", company: "", title: "" })
  const [lookingUp, setLookingUp] = useState(false)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState<{ created: number; updated: number; total: number } | null>(null)
  const [importedExpanded, setImportedExpanded] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)

  const filtered = useMemo(
    () => [...people.filter((p) => matchesPerson(p, search))].sort((a, b) => a.name.localeCompare(b.name)),
    [people, search]
  )

  // Split into active (with relations or manually created) vs imported-only
  const activePeople = useMemo(() => filtered.filter(isActive), [filtered])
  const importedPeople = useMemo(() => filtered.filter((p) => !isActive(p)), [filtered])

  const activeLetters = useMemo(() => {
    const letters = new Set<string>()
    for (const p of activePeople) {
      const l = p.name.charAt(0).toUpperCase()
      letters.add(/[A-Z]/.test(l) ? l : "#")
    }
    return letters
  }, [activePeople])

  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("")

  const scrollToLetter = (letter: string) => {
    const el = document.getElementById(`people-letter-${letter}`)
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const handleEmailBlur = async () => {
    const email = form.email.trim()
    if (!email) return
    setLookingUp(true)
    try {
      const res = await fetch(`/api/people/lookup-google?email=${encodeURIComponent(email)}`)
      if (res.ok) {
        const data = await res.json()
        setForm((f) => ({
          ...f,
          name: f.name || data.name || "",
          phone: f.phone || data.phone || "",
          company: f.company || data.company || "",
          title: f.title || data.title || "",
        }))
        if (data.photo) setAvatarUrl(data.photo)
      }
    } catch { /* silent */ }
    setLookingUp(false)
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const email = form.email.trim()
    const phone = form.phone.trim()
    const name = form.name.trim()
    if (!email && !phone && !name) return
    const p = await createPerson({
      name: name || undefined,
      email: email || undefined,
      phone: phone || undefined,
      company: form.company.trim() || undefined,
      title: form.title.trim() || undefined,
      avatarUrl: avatarUrl || undefined,
    })
    setDialogOpen(false)
    setForm({ name: "", email: "", phone: "", company: "", title: "" })
    setAvatarUrl(null)
    if (p) router.push(`/people/${p.id}`)
  }

  const handleSyncAll = async () => {
    setSyncing(true)
    setSyncResult(null)
    try {
      const res = await fetch("/api/people/sync-google-all", { method: "POST" })
      if (res.ok) {
        const data = await res.json()
        setSyncResult(data)
        reload()
      }
    } catch { /* silent */ }
    setSyncing(false)
  }

  const canSubmit = !!(form.email.trim() || form.phone.trim() || form.name.trim())

  if (loading) {
    return <div className="flex items-center justify-center p-12 text-muted-foreground">Loading people...</div>
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 md:px-6">
        <h1 className="page-title text-[1.75rem] font-medium tracking-tight leading-none">People</h1>
        <div className="flex items-center gap-2">
          <div className="flex rounded-md border overflow-hidden text-xs">
            {(["active", "all", "archived"] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setFilter(opt)}
                className={cn(
                  "px-2.5 py-1 transition-colors",
                  filter === opt ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/50"
                )}
              >
                {opt === "active" ? "Active" : opt === "all" ? "All" : "Archived"}
              </button>
            ))}
          </div>
          {/* Duplicates link */}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => router.push("/people/duplicates")}
            className="gap-1.5 text-muted-foreground"
            aria-label="Duplicates"
          >
            <GitMerge className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Duplicates</span>
          </Button>
          {/* Sync Google Contacts button */}
          <Button
            size="sm"
            variant="outline"
            onClick={handleSyncAll}
            disabled={syncing}
            className="gap-1.5"
          >
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{syncing ? "Syncing..." : "Sync Google"}</span>
          </Button>
          <Button size="sm" aria-label="New Person" onClick={() => setDialogOpen(true)} className="shadow-[0_1px_2px_rgba(99,102,241,0.30),_0_4px_12px_rgba(99,102,241,0.20)] hover:shadow-[0_2px_4px_rgba(99,102,241,0.35),_0_6px_16px_rgba(99,102,241,0.25)] hover:-translate-y-px transition-all duration-150">
            <Plus className="h-4 w-4 sm:mr-1" />
            <span className="hidden sm:inline">New Person</span>
          </Button>
        </div>
      </div>

      {/* Sync result banner */}
      {syncResult && (
        <div className="flex items-center gap-2 border-b bg-emerald-50 px-4 py-2 text-sm text-emerald-700 md:px-6">
          <CloudDownload className="h-4 w-4 shrink-0" />
          <span>
            Sync complete: <strong>{syncResult.total}</strong> Google contacts,{" "}
            <strong>{syncResult.created}</strong> new, <strong>{syncResult.updated}</strong> updated.
          </span>
          <button onClick={() => setSyncResult(null)} className="ml-auto text-emerald-500 hover:text-emerald-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Search bar + alphabet index */}
      <div className="border-b bg-muted/30">
        <div className="px-4 py-2.5 md:px-6">
          <div className="relative max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name, email, phone, company..."
              className="pl-8 h-8 text-sm"
            />
            {search && (
              <button onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
        {/* Alphabet index — only for active people */}
        <div className="flex flex-wrap gap-0.5 px-4 pb-2.5 md:px-6">
          {ALPHABET.map((letter) => {
            const active = activeLetters.has(letter)
            return (
              <button
                key={letter}
                type="button"
                disabled={!active}
                onClick={() => scrollToLetter(letter)}
                className={cn(
                  "h-6 w-6 rounded text-[11px] font-medium transition-colors",
                  active
                    ? "text-foreground hover:bg-accent"
                    : "text-muted-foreground/30 cursor-default"
                )}
              >
                {letter}
              </button>
            )
          })}
        </div>
      </div>

      {/* List */}
      <div ref={scrollRef} className="flex-1 overflow-auto p-4 md:p-6 space-y-8">
        {/* Active people */}
        {activePeople.length === 0 && importedPeople.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-4 py-12 text-muted-foreground">
            <Users className="h-12 w-12" />
            <p>{search ? "No contacts match your search." : filter === "archived" ? "No archived people." : "No people yet. Add your first contact."}</p>
            {search && <Button variant="outline" size="sm" onClick={() => setSearch("")}>Clear search</Button>}
          </div>
        ) : (
          <>
            {activePeople.length > 0 && (
              <PeopleGrid
                people={activePeople}
                filter={filter}
                onArchive={archivePerson}
                onUnarchive={unarchivePerson}
              />
            )}

            {/* Imported from Google — collapsible */}
            {importedPeople.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setImportedExpanded((v) => !v)}
                  className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors mb-3 group"
                >
                  {importedExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                  <span className="font-medium">
                    {importedPeople.length} Google contact{importedPeople.length !== 1 ? "s" : ""}
                  </span>
                  <span className="text-xs text-muted-foreground/60 group-hover:text-muted-foreground">
                    · not linked to anything in Kogno yet
                  </span>
                </button>

                {importedExpanded && (
                  <PeopleGrid
                    people={importedPeople}
                    filter={filter}
                    onArchive={archivePerson}
                    onUnarchive={unarchivePerson}
                  />
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* Create dialog */}
      <Dialog open={dialogOpen} onOpenChange={(v) => { if (!v) { setDialogOpen(false); setForm({ name: "", email: "", phone: "", company: "", title: "" }); setAvatarUrl(null) } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New Person</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="person-email" className="flex items-center gap-1.5">
                Email
                {lookingUp && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
                {lookingUp && <span className="text-[11px] text-muted-foreground font-normal">Looking up Google Contacts...</span>}
              </Label>
              <Input
                id="person-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                onBlur={handleEmailBlur}
                placeholder="email@..."
                autoFocus
                className="h-9"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="person-phone">Phone</Label>
              <Input
                id="person-phone"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                placeholder="+351..."
                className="h-9"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="person-name" className="flex items-center gap-1.5">
                Name
                <span className="text-[11px] text-muted-foreground font-normal">optional</span>
              </Label>
              <Input
                id="person-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Full name"
                className="h-9"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="person-company">Company</Label>
                <Input id="person-company" value={form.company} onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))} className="h-9" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="person-title">Title</Label>
                <Input id="person-title" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="CEO, CTO..." className="h-9" />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" onClick={() => { setDialogOpen(false); setForm({ name: "", email: "", phone: "", company: "", title: "" }); setAvatarUrl(null) }}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canSubmit || lookingUp}>
                {lookingUp ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
                Create
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
