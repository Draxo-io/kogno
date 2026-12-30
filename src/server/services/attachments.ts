/**
 * Note attachments service (NOT-18): Google Drive files attached to a note.
 * Only the reference is stored (id, name, type, link, modified time); the
 * content stays in Drive and is read on demand (read_note_attachment), never
 * indexed. Uses the Drive scopes the Drive integration already has.
 */

import { prisma } from "@/lib/prisma"
import { googleFetch } from "@/lib/google-token"
import { DRIVE_MIME, parseDriveLink, readStrategy } from "@/lib/drive-links"
import { invalid, notFound, ServiceError } from "./errors"

const DRIVE_FILES = "https://www.googleapis.com/drive/v3/files"
const FILE_FIELDS = "id,name,mimeType,webViewLink,iconLink,modifiedTime,size"
/** read_note_attachment returns at most this much text. */
export const MAX_ATTACHMENT_CHARS = 120_000

export interface DriveFileMeta {
  id: string
  name: string
  mimeType: string
  webViewLink?: string
  iconLink?: string
  modifiedTime?: string
  size?: string
}

async function workspaceUser(workspaceId: string): Promise<string> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { userId: true } })
  if (!ws) throw notFound("Workspace not found")
  return ws.userId
}

/** Drive errors the UI can act on ("Connect Google Drive"). */
export class DriveAccessError extends ServiceError {
  constructor(public code: "no_token" | "scope_missing" | "not_found" | "api_error", message: string) {
    super(code === "not_found" ? 404 : 403, message, { code })
  }
}

async function drive(userId: string, url: string | URL, init?: RequestInit): Promise<Response> {
  const res = await googleFetch(userId, url, init)
  if (!res) throw new DriveAccessError("no_token", "Google is not connected")
  if (res.status === 403) throw new DriveAccessError("scope_missing", "Kogno can't read Google Drive yet")
  if (res.status === 404) throw new DriveAccessError("not_found", "File not found in Google Drive")
  if (res.status === 401) throw new DriveAccessError("no_token", "Google needs to be reconnected")
  if (!res.ok) throw new DriveAccessError("api_error", `Google Drive error (${res.status})`)
  return res
}

export async function getDriveFile(userId: string, fileId: string): Promise<DriveFileMeta> {
  const url = new URL(`${DRIVE_FILES}/${encodeURIComponent(fileId)}`)
  url.searchParams.set("fields", FILE_FIELDS)
  url.searchParams.set("supportsAllDrives", "true")
  return (await drive(userId, url)).json()
}

/** Drive search by name (or the user's recent files when `q` is empty). */
export async function searchDrive(workspaceId: string, q: string, limit = 12): Promise<DriveFileMeta[]> {
  const userId = await workspaceUser(workspaceId)
  const url = new URL(DRIVE_FILES)
  const terms = ["trashed=false", `mimeType!='${DRIVE_MIME.folder}'`]
  const query = q.trim()
  if (query) terms.push(`name contains '${query.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`)
  url.searchParams.set("q", terms.join(" and "))
  url.searchParams.set("fields", `files(${FILE_FIELDS})`)
  url.searchParams.set("pageSize", String(limit))
  url.searchParams.set("orderBy", query ? "modifiedTime desc" : "viewedByMeTime desc")
  url.searchParams.set("supportsAllDrives", "true")
  url.searchParams.set("includeItemsFromAllDrives", "true")
  const data = await (await drive(userId, url)).json()
  return data.files ?? []
}

/**
 * NOT-18 + PRJ-02: the most recent files inside the project's Drive folders
 * (their direct children), shown first when attaching to a note of the project.
 */
export async function listDriveFolderFiles(workspaceId: string, folderIds: string[], limit = 8): Promise<DriveFileMeta[]> {
  const ids = folderIds.filter((id) => /^[A-Za-z0-9_-]+$/.test(id)).slice(0, 10)
  if (ids.length === 0) return []
  const userId = await workspaceUser(workspaceId)
  const url = new URL(DRIVE_FILES)
  const parents = ids.map((id) => `'${id}' in parents`).join(" or ")
  url.searchParams.set("q", `trashed=false and mimeType!='${DRIVE_MIME.folder}' and (${parents})`)
  url.searchParams.set("fields", `files(${FILE_FIELDS})`)
  url.searchParams.set("pageSize", String(limit))
  url.searchParams.set("orderBy", "modifiedTime desc")
  url.searchParams.set("supportsAllDrives", "true")
  url.searchParams.set("includeItemsFromAllDrives", "true")
  const data = await (await drive(userId, url)).json()
  return data.files ?? []
}

/** Files attached to other notes of the note's projects, most recent first. */
export async function projectAttachmentSuggestions(workspaceId: string, projectIds: string[], excludeNoteId?: string) {
  if (projectIds.length === 0) return []
  const rows = await prisma.noteAttachment.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      ...(excludeNoteId && { noteId: { not: excludeNoteId } }),
      note: { archivedAt: null, projects: { some: { projectId: { in: projectIds } } } },
    },
    orderBy: { createdAt: "desc" },
    take: 30,
  })
  const seen = new Set<string>()
  return rows.filter((r) => (seen.has(r.driveFileId) ? false : (seen.add(r.driveFileId), true))).slice(0, 8)
}

export async function listAttachments(workspaceId: string, noteId: string) {
  return prisma.noteAttachment.findMany({
    where: { workspaceId, noteId, archivedAt: null },
    orderBy: { createdAt: "asc" },
  })
}

async function assertNote(workspaceId: string, noteId: string) {
  const note = await prisma.note.findFirst({ where: { id: noteId, workspaceId }, select: { id: true } })
  if (!note) throw notFound()
}

/** Attaches a Drive file (by id or pasted link). Re-attaching a removed one brings it back. */
export async function addAttachment(
  workspaceId: string,
  noteId: string,
  input: { driveFileId?: string | null; url?: string | null; source?: "manual" | "link" | "calendar"; meta?: Partial<DriveFileMeta> },
) {
  await assertNote(workspaceId, noteId)
  const fileId = input.driveFileId || parseDriveLink(input.url)
  if (!fileId) throw invalid("That isn't a Google Drive link")
  let meta: DriveFileMeta
  if (input.meta?.name && input.meta.mimeType) {
    meta = { id: fileId, name: input.meta.name, mimeType: input.meta.mimeType, ...input.meta }
  } else {
    meta = await getDriveFile(await workspaceUser(workspaceId), fileId)
  }
  const data = {
    name: meta.name,
    mimeType: meta.mimeType,
    webViewLink: meta.webViewLink ?? `https://drive.google.com/file/d/${fileId}/view`,
    iconLink: meta.iconLink ?? null,
    modifiedTime: meta.modifiedTime ? new Date(meta.modifiedTime) : null,
    sizeBytes: meta.size ? Math.min(Number(meta.size), 2_147_483_647) : null,
    source: input.source ?? (input.url ? "link" : "manual"),
  }
  return prisma.noteAttachment.upsert({
    where: { noteId_driveFileId: { noteId, driveFileId: fileId } },
    create: { workspaceId, noteId, driveFileId: fileId, ...data },
    update: { ...data, archivedAt: null },
  })
}

/** ✕ on an attachment: the note forgets it; nothing changes in Drive. */
export async function removeAttachment(workspaceId: string, noteId: string, attachmentId: string) {
  const row = await prisma.noteAttachment.findFirst({ where: { id: attachmentId, noteId, workspaceId } })
  if (!row) throw notFound()
  return prisma.noteAttachment.update({ where: { id: row.id }, data: { archivedAt: new Date() } })
}

/** Drive files on the calendar invite enter on their own (best effort). */
export async function attachCalendarFiles(
  workspaceId: string,
  noteId: string,
  files: { fileId: string; title: string; mimeType: string; webViewLink: string; iconLink: string | null }[],
) {
  for (const f of files) {
    try {
      await addAttachment(workspaceId, noteId, {
        driveFileId: f.fileId,
        source: "calendar",
        meta: { name: f.title, mimeType: f.mimeType, webViewLink: f.webViewLink, iconLink: f.iconLink ?? undefined },
      })
    } catch (err) {
      console.error(`attachCalendarFiles(${noteId}, ${f.fileId}) failed:`, err)
    }
  }
}

async function pdfText(bytes: ArrayBuffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf")
  const pdf = await getDocumentProxy(new Uint8Array(bytes))
  const { text } = await extractText(pdf, { mergePages: true })
  return Array.isArray(text) ? text.join("\n\n") : text
}

/**
 * The content of an attachment, for the MCP (read_note_attachment):
 * Docs → Markdown, Sheets → CSV (first sheet), Slides → text, PDF → text.
 */
export async function readAttachment(workspaceId: string, noteId: string, attachmentId: string) {
  const row = await prisma.noteAttachment.findFirst({ where: { id: attachmentId, noteId, workspaceId, archivedAt: null } })
  if (!row) throw notFound("Attachment not found")
  const strategy = readStrategy(row.mimeType)
  if (!strategy) throw invalid(`Kogno can't read this kind of file (${row.mimeType}). Open it in Drive: ${row.webViewLink}`)
  const userId = await workspaceUser(workspaceId)
  const id = encodeURIComponent(row.driveFileId)
  let format: string
  let content: string
  if (strategy.via === "export") {
    const res = await drive(userId, `${DRIVE_FILES}/${id}/export?mimeType=${encodeURIComponent(strategy.exportMime)}`)
    content = await res.text()
    format = strategy.format
  } else {
    const res = await drive(userId, `${DRIVE_FILES}/${id}?alt=media&supportsAllDrives=true`)
    if (strategy.via === "pdf") {
      content = await pdfText(await res.arrayBuffer())
      format = "text"
    } else {
      content = await res.text()
      format = strategy.format
    }
  }
  const truncated = content.length > MAX_ATTACHMENT_CHARS
  return {
    attachment: { id: row.id, name: row.name, mimeType: row.mimeType, url: row.webViewLink },
    format,
    content: truncated ? content.slice(0, MAX_ATTACHMENT_CHARS) : content,
    truncated,
  }
}
