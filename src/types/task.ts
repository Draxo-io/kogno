export interface TaskPersonRef { id: string; name: string; threeLetterCode: string; avatarUrl: string | null }

export interface TaskWithRelations {
  /** APP | MCP | IMPORT | SYSTEM — MCP records show a small badge. */
  createdVia?: string
  id: string
  title: string
  description: string | null
  status: "DONE" | "NOT_DONE"
  progress: number
  priority: "HIGH" | "MEDIUM" | "LOW" | "NONE"
  /** TSK-22: hidden order score (higher first). */
  rank?: number
  dueDate: string | null
  scheduledDate: string | null
  completedAt: string | null
  routineId: string | null
  noteId: string | null
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  projects: { projectId: string; project: { id: string; name: string; parent?: { id: string; name: string } | null } }[]
  people: { personId: string; person: TaskPersonRef }[]
  routine: { id: string; title: string } | null
  // ── Follow-ups (spec 2.1b) — optional so older payloads still type-check ──
  /** Set = a follow-up: this person delivers it to me. */
  assigneePersonId?: string | null
  assignee?: (TaskPersonRef & { email: string | null; phone: string | null }) | null
  nudgeCount?: number
  agreedInNoteId?: string | null
  agreedInNote?: { id: string; title: string; date: string | null } | null
  /** My task created to chase this follow-up. */
  followUpOfId?: string | null
  followUpOf?: { id: string; title: string; status: "DONE" | "NOT_DONE"; assigneePersonId: string | null; assignee: { id: string; name: string } | null } | null
  // ── TSK-10 / TSK-12 ──
  starredOn?: string | null
  workedCount?: number
  postponedCount?: number
  // ── TRK-01: a step of a track ──
  trackId?: string | null
  trackOrder?: number | null
  estimateMinutes?: number | null
  track?: { id: string; name: string; shortName: string | null; status: "ACTIVE" | "PAUSED" | "DONE"; _count?: { tasks: number } } | null
  /** RTN-02: occurrences of its routine this task absorbed. */
  skippedCount?: number
  /** Times its track moved it forward (not my postponements). */
  replannedCount?: number
  /** TSK-20: dated comments (they replaced the description), newest first. */
  comments?: TaskComment[]
}

export interface TaskComment {
  id: string
  text: string
  /** "me" | "claude" (written through the MCP) */
  author: string
  createdAt: string
  editedAt: string | null
}

export interface KanbanColumn {
  id: string
  label: string
  date: Date | null // null for overdue column
  tasks: TaskWithRelations[]
}
