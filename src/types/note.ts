export interface MeetingNextStep {
  owner: string | null
  title: string
  text: string | null
}

export interface MeetingParticipant {
  name?: string
  email?: string
  personId?: string
}

/** Google Meet "Anotações do Gemini" attached to a note. */
export interface MeetingRecordView {
  id: string
  docTitle: string
  docUrl: string
  meetingAt: string | null
  summary: string | null
  nextSteps: MeetingNextStep[] | null
  details: string | null
  transcript: string | null
  durationLabel: string | null
  participants: MeetingParticipant[] | null
}

export interface NoteWithRelations {
  /** APP | MCP | IMPORT | SYSTEM — MCP records show a small badge. */
  createdVia?: string
  id: string
  title: string
  body: Record<string, unknown> | null
  bodyMd: string | null
  source: string
  date: string | null
  time: string | null
  locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
  locationValue: string | null
  isDraft: boolean
  needsReview?: boolean
  calendarEventId?: string | null
  /** NOT-03: end of the calendar event. */
  eventEndAt?: string | null
  /** NOT-15: the call link, apart from the platform name. */
  locationLink?: string | null
  locationLat?: number | null
  locationLng?: number | null
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  projects: { projectId: string; project: { id: string; name: string; parent?: { id: string; name: string } | null } }[]
  people: { personId: string; person: { id: string; name: string; threeLetterCode: string; email?: string | null; avatarUrl?: string | null } }[]
  annotations: NoteAnnotation[]
  tasks: {
    id: string
    title: string
    status: "DONE" | "NOT_DONE"
    priority: "HIGH" | "MEDIUM" | "LOW" | "NONE"
  }[]
  meetingRecords?: MeetingRecordView[]
  /** Follow-ups agreed in this meeting (Task.agreedInNoteId). */
  agreedTasks?: { id: string; title: string; status: "DONE" | "NOT_DONE"; assigneePersonId: string | null }[]
  /** NOT-18: Drive documents attached to the note. */
  attachments?: {
    id: string
    driveFileId: string
    name: string
    mimeType: string
    webViewLink: string
    modifiedTime: string | null
    sizeBytes: number | null
    source: string
  }[]
  /** The signed-in user (GET /api/notes/<id>), to tell "I do" from "Others do". */
  viewer?: { name: string | null; email: string | null }
  _count?: { tasks: number; annotations: number; meetingRecords?: number }
}

/**
 * A note as GET /api/notes returns it (lite shape, `noteListSelect`): no body,
 * no annotations, no tasks. Open GET /api/notes/<id> for the full note.
 */
export interface NoteListItem {
  createdVia?: string
  id: string
  title: string
  source: string
  date: string | null
  time: string | null
  locationType: "LOCATION" | "VOICE_CALL" | "VIDEO_CALL" | null
  locationValue: string | null
  isDraft: boolean
  needsReview?: boolean
  calendarEventId?: string | null
  eventEndAt?: string | null
  archivedAt: string | null
  createdAt: string
  updatedAt: string
  projects: { projectId: string; project: { id: string; name: string; parent?: { id: string; name: string } | null } }[]
  people: { personId: string; person: { id: string; name: string; threeLetterCode: string; avatarUrl?: string | null } }[]
  _count?: { tasks: number; annotations: number; meetingRecords?: number }
}

export interface NoteAnnotation {
  id: string
  noteId: string
  authorName: string
  text: string
  createdAt: string
}
