"use client"

import { useRef, useState } from "react"
import Link from "next/link"
import { AtSign, Plus, Users, X } from "lucide-react"
import { Avatar } from "@/components/people/person-avatar"
import { PersonSearch, type PickerPerson } from "@/components/tasks/task-pickers"
import type { ProjectMember, ProjectRole, ProjectWithRelations } from "@/types/project"
import { normaliseEmailDomain } from "@/lib/project-slug"
import { cn } from "@/lib/utils"

export const ROLE_LABELS: Record<ProjectRole, string> = {
  CLIENT: "Client",
  PARTNER: "Partner",
  ACCOUNTANT: "Accountant",
  LAWYER: "Lawyer",
  SUPPLIER: "Supplier",
  OTHER: "Other",
}

type Result = Promise<{ ok: boolean; error?: string }>

/**
 * PRJ-01: the project's members, editable (✕ removes, + Add), each with a
 * role (UNI-03). Below, the people who only appear in the project's notes,
 * with "+ member" in one click. Then the project's email domains (UNI-03).
 */
export function ProjectPeopleSection({
  project, people, readOnly, onAdd, onRemove, onSetRole, onSetDomains,
}: {
  project: Pick<ProjectWithRelations, "id" | "members" | "notePeople" | "emailDomains">
  people: PickerPerson[]
  readOnly?: boolean
  onAdd: (personId: string) => Result
  onRemove: (personId: string) => Result
  onSetRole: (personId: string, role: ProjectRole | null) => Result
  onSetDomains: (domains: string[]) => Result
}) {
  const members = project.members ?? []
  const notePeople = project.notePeople ?? []
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef<Set<string>>(new Set())
  const [, force] = useState(0)

  // One request at a time per person (double clicks, the canonical guard).
  const run = async (key: string, fn: () => Result) => {
    if (busy.current.has(key)) return
    busy.current.add(key)
    force((n) => n + 1)
    try {
      const r = await fn()
      setError(r.ok ? null : r.error ?? "Something went wrong")
    } finally {
      busy.current.delete(key)
      force((n) => n + 1)
    }
  }

  return (
    <section data-testid="project-people">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Users className="h-4 w-4" />
          People
          {members.length > 0 && <span className="text-xs font-normal text-muted-foreground">{members.length}</span>}
        </h3>
        {!readOnly && !adding && (
          <button type="button" onClick={() => setAdding(true)}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            <Plus className="h-3.5 w-3.5" /> Add
          </button>
        )}
      </div>

      {adding && (
        <div className="mb-3 max-w-sm">
          <PersonSearch
            autoFocus
            people={people}
            exclude={members.map((m) => m.personId)}
            placeholder="Add a person to this project…"
            onPick={(p) => { setAdding(false); run(p.id, () => onAdd(p.id)) }}
            onDismiss={() => setAdding(false)}
          />
        </div>
      )}

      {members.length === 0 ? (
        <p className="text-xs text-muted-foreground">No members yet. Members are suggested when you write notes and tasks for this project.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {members.map((m) => (
            <MemberChip key={m.personId} member={m} readOnly={readOnly} busy={busy.current.has(m.personId)}
              onRemove={() => run(m.personId, () => onRemove(m.personId))}
              onSetRole={(role) => run(m.personId, () => onSetRole(m.personId, role))} />
          ))}
        </ul>
      )}

      {notePeople.length > 0 && (
        <div className="mt-4">
          <p className="mb-1.5 text-xs text-muted-foreground">Also in this project&apos;s notes</p>
          <ul className="flex flex-col gap-1">
            {notePeople.map(({ person, noteCount }) => (
              <li key={person.id} className="flex items-center gap-2 text-sm">
                <Avatar person={person} size={20} ring={false} />
                <Link href={`/people/${person.id}`} className="min-w-0 truncate hover:underline">{person.name}</Link>
                <span className="shrink-0 text-xs text-muted-foreground">· {noteCount} {noteCount === 1 ? "note" : "notes"}</span>
                {!readOnly && (
                  <button type="button" disabled={busy.current.has(person.id)} onClick={() => run(person.id, () => onAdd(person.id))}
                    className="shrink-0 rounded px-1.5 py-0.5 text-xs text-primary hover:bg-accent disabled:opacity-50">
                    + member
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <EmailDomains domains={project.emailDomains ?? []} readOnly={readOnly} onChange={(d) => run("domains", () => onSetDomains(d))} />

      {error && <p role="alert" className="mt-2 text-xs text-[var(--danger)]">{error}</p>}
    </section>
  )
}

function MemberChip({ member: m, readOnly, busy, onRemove, onSetRole }: {
  member: ProjectMember; readOnly?: boolean; busy: boolean; onRemove: () => void; onSetRole: (role: ProjectRole | null) => void
}) {
  return (
    <li data-testid="project-member" className={cn("flex items-center gap-1.5 rounded-full border bg-card py-0.5 pl-0.5 pr-1.5 text-sm", busy && "opacity-60")}>
      <Avatar person={m.person} size={24} ring={false} />
      <Link href={`/people/${m.personId}`} className="max-w-[10rem] truncate hover:underline">{m.person.name}</Link>
      {readOnly ? (
        m.role && <span className="text-xs text-muted-foreground">{ROLE_LABELS[m.role]}</span>
      ) : (
        <select
          aria-label={`Role of ${m.person.name}`}
          value={m.role ?? ""}
          disabled={busy}
          onChange={(e) => onSetRole((e.target.value || null) as ProjectRole | null)}
          className="h-6 rounded border-0 bg-transparent px-0.5 text-xs text-muted-foreground outline-none hover:text-foreground focus:ring-1 focus:ring-ring"
        >
          <option value="">Role…</option>
          {(Object.keys(ROLE_LABELS) as ProjectRole[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
        </select>
      )}
      {!readOnly && (
        <button type="button" aria-label={`Remove ${m.person.name} from the project`} title="Remove from project" disabled={busy} onClick={onRemove}
          className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-[var(--danger)]">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  )
}

/** UNI-03: "@acme.pt" — the domains of the project's organisations. */
function EmailDomains({ domains, readOnly, onChange }: { domains: string[]; readOnly?: boolean; onChange: (d: string[]) => void }) {
  const [draft, setDraft] = useState("")
  const [open, setOpen] = useState(false)
  const [invalid, setInvalid] = useState(false)
  if (readOnly && domains.length === 0) return null
  const add = () => {
    const d = normaliseEmailDomain(draft)
    if (!d) { setInvalid(true); return }
    setDraft(""); setInvalid(false); setOpen(false)
    if (!domains.includes(d)) onChange([...domains, d])
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5 text-xs" data-testid="project-domains">
      <span className="flex items-center gap-1 text-muted-foreground"><AtSign className="h-3.5 w-3.5" /> Email domains</span>
      {domains.map((d) => (
        <span key={d} className="inline-flex items-center gap-1 rounded bg-[var(--chip-bg)] px-1.5 py-0.5 font-mono text-[11px]">
          @{d}
          {!readOnly && (
            <button type="button" aria-label={`Remove @${d}`} onClick={() => onChange(domains.filter((x) => x !== d))} className="text-muted-foreground hover:text-[var(--danger)]">
              <X className="h-3 w-3" />
            </button>
          )}
        </span>
      ))}
      {!readOnly && (open ? (
        <form onSubmit={(e) => { e.preventDefault(); add() }} className="flex items-center gap-1">
          <input autoFocus value={draft} onChange={(e) => { setDraft(e.target.value); setInvalid(false) }} onBlur={() => { if (!draft) setOpen(false) }}
            placeholder="company.com" aria-invalid={invalid}
            className={cn("h-6 w-36 rounded border bg-background px-1.5 font-mono text-[11px] outline-none focus:ring-1 focus:ring-ring", invalid && "border-[var(--danger)]")} />
          <button type="submit" className="rounded px-1.5 py-0.5 text-primary hover:bg-accent">Add</button>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground">
          {domains.length ? "+" : "+ Add domain"}
        </button>
      ))}
    </div>
  )
}
