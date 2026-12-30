"use client"

import { Loader2, Plus, UserCheck } from "lucide-react"
import { Avatar } from "./person-avatar"

export interface ConflictCandidate {
  id: string
  name: string
  email?: string | null
  phone?: string | null
  company?: string | null
  avatarUrl?: string | null
}

/**
 * NOT-07: when "Create" finds a contact with the same (or a very similar)
 * full name, email or phone, the server answers 409 with candidates. This
 * block sits under the field — not inside the dropdown, where it went
 * unnoticed — and asks plainly "Is it this person?".
 */
export function PersonConflictBlock({
  typed,
  candidates,
  creating,
  onPick,
  onCreateAnyway,
  onCancel,
}: {
  typed: string
  candidates: ConflictCandidate[]
  creating?: boolean
  onPick: (c: ConflictCandidate) => void
  onCreateAnyway: () => void
  onCancel?: () => void
}) {
  if (candidates.length === 0) return null
  return (
    <div role="alertdialog" aria-label="Is it this person?" data-testid="person-conflict"
      className="mt-2 rounded-lg border-2 border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950/30">
      <p className="font-semibold text-amber-900 dark:text-amber-200">Is it this person?</p>
      <p className="mt-0.5 text-xs text-amber-800/80 dark:text-amber-300/80">A contact like “{typed}” already exists.</p>
      <ul className="mt-2 space-y-1">
        {candidates.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => onPick(c)}
              className="flex w-full items-center gap-2 rounded-md border border-amber-200 bg-background px-2.5 py-1.5 text-left hover:bg-accent dark:border-amber-800">
              <Avatar person={c} size={22} ring={false} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{c.name}</span>
                {(c.email || c.company || c.phone) && (
                  <span className="block truncate text-xs text-muted-foreground">{[c.email, c.phone, c.company].filter(Boolean).join(" · ")}</span>
                )}
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary"><UserCheck className="h-3.5 w-3.5" /> Yes, this one</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" onClick={onCreateAnyway} disabled={creating}
          className="inline-flex items-center gap-1 text-xs font-medium text-amber-900 underline-offset-2 hover:underline dark:text-amber-200">
          {creating ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
          No, create “{typed}”
        </button>
        {onCancel && <button type="button" onClick={onCancel} className="text-xs text-muted-foreground hover:text-foreground">Cancel</button>}
      </div>
    </div>
  )
}
