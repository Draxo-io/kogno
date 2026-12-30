/**
 * drive-links.ts
 * NOT-18: Google Drive references pasted or found on calendar invites.
 * Pure module, safe for tests and client code.
 */

const ID = "[A-Za-z0-9_-]{10,}"
const PATTERNS = [
  new RegExp(`docs\\.google\\.com/(?:document|spreadsheets|presentation|forms|drawings)/(?:u/\\d+/)?d/(?:e/)?(${ID})`),
  new RegExp(`drive\\.google\\.com/(?:u/\\d+/)?file/d/(${ID})`),
  new RegExp(`drive\\.google\\.com/(?:u/\\d+/)?drive/(?:u/\\d+/)?folders/(${ID})`),
  new RegExp(`drive\\.google\\.com/(?:open|uc)\\?(?:.*&)?id=(${ID})`),
]

/** The Drive file id in a Drive/Docs link, or null when it isn't one. */
export function parseDriveLink(input: string | null | undefined): string | null {
  const s = input?.trim()
  if (!s) return null
  let url: URL
  try {
    url = new URL(s)
  } catch {
    return null
  }
  if (!/(^|\.)(docs|drive)\.google\.com$/.test(url.hostname)) return null
  const flat = `${url.hostname}${url.pathname}${url.search}`
  for (const re of PATTERNS) {
    const m = flat.match(re)
    if (m) return m[1]
  }
  return null
}

export const DRIVE_MIME = {
  doc: "application/vnd.google-apps.document",
  sheet: "application/vnd.google-apps.spreadsheet",
  slides: "application/vnd.google-apps.presentation",
  folder: "application/vnd.google-apps.folder",
  pdf: "application/pdf",
} as const

export type AttachmentKind = "doc" | "sheet" | "slides" | "pdf" | "folder" | "file"

export function attachmentKind(mimeType: string): AttachmentKind {
  switch (mimeType) {
    case DRIVE_MIME.doc: return "doc"
    case DRIVE_MIME.sheet: return "sheet"
    case DRIVE_MIME.slides: return "slides"
    case DRIVE_MIME.folder: return "folder"
    case DRIVE_MIME.pdf: return "pdf"
    default: return "file"
  }
}

export function attachmentLabel(mimeType: string): string {
  return { doc: "Google Docs", sheet: "Google Sheets", slides: "Google Slides", pdf: "PDF", folder: "Folder", file: "File" }[attachmentKind(mimeType)]
}

/**
 * How read_note_attachment reads a file: Docs → Markdown, Sheets → CSV,
 * Slides → plain text (Drive export), PDF → text extracted from the bytes,
 * plain text files as they are; anything else is not readable.
 */
export function readStrategy(mimeType: string):
  | { via: "export"; exportMime: string; format: "markdown" | "csv" | "text" }
  | { via: "pdf" }
  | { via: "download"; format: "text" }
  | null {
  switch (attachmentKind(mimeType)) {
    case "doc": return { via: "export", exportMime: "text/markdown", format: "markdown" }
    case "sheet": return { via: "export", exportMime: "text/csv", format: "csv" }
    case "slides": return { via: "export", exportMime: "text/plain", format: "text" }
    case "pdf": return { via: "pdf" }
    case "folder": return null
    default:
      return /^text\/|^application\/(json|xml)$/.test(mimeType) ? { via: "download", format: "text" } : null
  }
}

export interface CalendarAttachment {
  fileUrl?: string
  fileId?: string
  title?: string
  mimeType?: string
  iconLink?: string
}

/** Drive files attached to a calendar invite (Calendar returns them on the event). */
export function driveFilesFromEvent(attachments: CalendarAttachment[] | null | undefined): { fileId: string; title: string; mimeType: string; webViewLink: string; iconLink: string | null }[] {
  const out: { fileId: string; title: string; mimeType: string; webViewLink: string; iconLink: string | null }[] = []
  for (const a of attachments ?? []) {
    const fileId = a.fileId ?? parseDriveLink(a.fileUrl)
    if (!fileId || out.some((o) => o.fileId === fileId)) continue
    out.push({
      fileId,
      title: a.title ?? "Untitled file",
      mimeType: a.mimeType ?? "application/octet-stream",
      webViewLink: a.fileUrl ?? `https://drive.google.com/file/d/${fileId}/view`,
      iconLink: a.iconLink ?? null,
    })
  }
  return out
}
