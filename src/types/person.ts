export interface ContactEntry {
  label: string
  value: string
}

export interface PersonWithRelations {
  /** APP | MCP | IMPORT | SYSTEM — MCP records show a small badge. */
  createdVia?: string
  id: string
  name: string
  email: string | null
  phone: string | null
  company: string | null
  title: string | null
  avatarUrl: string | null
  /** PPL-01: GOOGLE | GRAVATAR | UNAVATAR | LOGO | MANUAL; null = not looked up yet. */
  avatarSource?: string | null
  googleContactId: string | null
  importedFromGoogle: boolean
  googleSyncedAt: string | null
  bio: string | null
  linkedin: string | null
  twitter: string | null
  instagram: string | null
  facebook: string | null
  emails: ContactEntry[] | null
  phones: ContactEntry[] | null
  threeLetterCode: string
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  notes: { noteId: string; note: { id: string; title: string; isDraft: boolean; date: string | null; time?: string | null; needsReview?: boolean } }[]
  projects: { projectId: string; project: { id: string; name: string; status: string; parent?: { id: string; name: string } | null } }[]
  /** Other active contacts sharing an email, phone or exact name (detail endpoint only). */
  possibleDuplicates?: { id: string; name: string }[]
}
