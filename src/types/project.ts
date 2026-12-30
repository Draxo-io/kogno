export type ProjectRole = "CLIENT" | "PARTNER" | "ACCOUNTANT" | "LAWYER" | "SUPPLIER" | "OTHER"

export interface ProjectPersonLite {
  id: string
  name: string
  threeLetterCode?: string
  avatarUrl?: string | null
  avatarSource?: string | null
  email?: string | null
  company?: string | null
  title?: string | null
}

/** PRJ-01 / UNI-03: a member of the project, with a role. */
export interface ProjectMember {
  personId: string
  role: ProjectRole | null
  person: ProjectPersonLite
}

/** PRJ-02 / UNI-02: a folder or link of the project. */
export interface ProjectResourceRow {
  id: string
  type: import("@/lib/project-resources").ResourceType
  label: string | null
  url: string | null
  value: string | null
  externalId: string | null
  position: number
  createdVia?: string
}

export interface ProjectWithRelations {
  /** APP | MCP | IMPORT | SYSTEM — MCP records show a small badge. */
  createdVia?: string
  id: string
  name: string
  /** UNI-01: stable identity ("acme/geral"). */
  slug?: string
  aliases?: string[]
  /** UNI-03: email domains of the project's organisations. */
  emailDomains?: string[]
  description?: string | null
  parentId: string | null
  parent?: { id: string; name: string; slug?: string } | null
  status: "ACTIVE" | "ARCHIVED"
  isFavorite: boolean
  folderUrl?: string | null
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  _count?: { tasks: number; notes: number; people: number }
  children?: ProjectSummary[]
  tasks: { taskId: string; task: import("./task").TaskWithRelations }[]
  notes: ProjectNoteRow[]
  /** Total notes of the project and its sub-projects (`notes` is the first page). */
  notesTotal?: number
  /** List view: member ids and avatars. Detail view: the members, as before. */
  people: { personId: string; person: ProjectPersonLite }[]
  members?: ProjectMember[]
  /** People who appear in the project's notes but are not members. */
  notePeople?: { person: ProjectPersonLite; noteCount: number }[]
  routines?: { id: string; title: string; status: string; repeatType: string; repeatDays: number[]; repeatInterval: number; repeatMonthBy: string | null; startDate: string }[]
  resources?: ProjectResourceRow[]
}

export interface ProjectNoteRow {
  noteId: string
  note: { id: string; title: string; isDraft: boolean; date: string | null; time: string | null; createdVia?: string; people: { personId: string; person: { id: string; name: string; threeLetterCode: string; avatarUrl?: string | null } }[] }
}

export interface ProjectSummary {
  id: string
  name: string
  slug?: string
  parentId: string | null
  status: "ACTIVE" | "ARCHIVED"
  isFavorite: boolean
  _count?: { tasks: number; notes: number; people: number }
  people?: { personId: string; person: ProjectPersonLite }[]
}
