/**
 * Drive folders the app writes in (UNI-09, UNI-07, UNI-08), with the
 * `drive.file` scope only: Kogno may create folders, and write only in
 * folders it created or that the user picked in the Google Picker.
 *
 *   - createDriveFolder: a new project's folder, inside the group's folder
 *     (or a folder picked once in the Picker) — or in My Drive's root.
 *   - writeKognoFile: the `.kogno.json` link file in such a folder.
 *   - archiveDriveFolder: moves such a folder to "_Archive" next to it.
 *   - driveFolderPath: "Empreendedorismo/Acme" — for the local script of
 *     a reorganisation (read-only).
 *
 * Errors carry a `code` the UI acts on: scope_missing (ask for the Drive
 * permission through startGoogleConsent("drive")), not_accessible (pick the
 * folder in the Picker first), no_token, api_error.
 */

import { prisma } from "@/lib/prisma"
import { getGoogleAccount, googleFetch, hasScope, type GoogleAccount } from "@/lib/google-token"
import { DRIVE_MIME } from "@/lib/drive-links"
import { KOGNO_FILE_NAME, serialiseKognoFile, type KognoFile } from "@/lib/kogno-file"
import { ARCHIVE_FOLDER_NAME } from "@/lib/archive-checklist"
import { ServiceError } from "./errors"

const FILES = "https://www.googleapis.com/drive/v3/files"
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"

export type DriveFolderErrorCode = "scope_missing" | "not_accessible" | "no_token" | "api_error"

export class DriveFolderError extends ServiceError {
  constructor(public code: DriveFolderErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(code === "scope_missing" || code === "no_token" ? 403 : code === "not_accessible" ? 409 : 400, message, { code, feature: "drive", ...details })
  }
}

interface DriveCtx { userId: string; account: GoogleAccount }

/** The user's Google account, with the drive.file permission — or the error that asks for it. */
export async function driveWriteContext(workspaceId: string): Promise<DriveCtx> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { userId: true } })
  if (!ws) throw new DriveFolderError("no_token", "Google is not connected.")
  const account = await getGoogleAccount(ws.userId)
  if (!account) throw new DriveFolderError("no_token", "Google is not connected.")
  if (!hasScope(account.scope, DRIVE_FILE_SCOPE)) {
    throw new DriveFolderError("scope_missing", "Kogno doesn't have permission to create folders in your Google Drive yet.")
  }
  return { userId: ws.userId, account }
}

async function call(ctx: DriveCtx, url: string | URL, init: RequestInit = {}) {
  const res = await googleFetch(ctx.userId, url, init, { account: ctx.account })
  if (!res) throw new DriveFolderError("no_token", "Google is not connected.")
  return res
}

async function failure(res: Response, what: string, details: Record<string, unknown> = {}): Promise<never> {
  const body = await res.text().catch(() => "")
  if (res.status === 403 && /insufficient(Permissions|Scopes)|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(body) && /scope/i.test(body)) {
    throw new DriveFolderError("scope_missing", "Kogno doesn't have permission to write in your Google Drive yet.", details)
  }
  if (res.status === 403 || res.status === 404) {
    throw new DriveFolderError("not_accessible", `Kogno can't ${what}: pick the folder in Google Drive first, so Kogno may use it.`, details)
  }
  throw new DriveFolderError("api_error", `Google Drive error (${res.status}) while trying to ${what}.`, details)
}

const escapeQ = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")

export interface CreatedFolder { id: string; name: string; url: string }

/** Creates a folder named `name` inside `parentId` (null = My Drive's root). */
export async function createDriveFolder(workspaceId: string, name: string, parentId: string | null): Promise<CreatedFolder> {
  const ctx = await driveWriteContext(workspaceId)
  const url = new URL(FILES)
  url.searchParams.set("supportsAllDrives", "true")
  url.searchParams.set("fields", "id,name,webViewLink")
  const res = await call(ctx, url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: DRIVE_MIME.folder, ...(parentId && { parents: [parentId] }) }),
  })
  if (!res.ok) await failure(res, "create a folder there", { parentFolderId: parentId })
  const data = (await res.json()) as { id: string; name: string; webViewLink?: string }
  return { id: data.id, name: data.name, url: data.webViewLink ?? `https://drive.google.com/drive/folders/${data.id}` }
}

/** Writes (or replaces) `.kogno.json` in a folder Kogno may write in. */
export async function writeKognoFile(workspaceId: string, folderId: string, file: KognoFile): Promise<{ fileId: string; updated: boolean }> {
  const ctx = await driveWriteContext(workspaceId)
  const list = new URL(FILES)
  list.searchParams.set("q", `name='${KOGNO_FILE_NAME}' and '${escapeQ(folderId)}' in parents and trashed=false`)
  list.searchParams.set("fields", "files(id)")
  list.searchParams.set("supportsAllDrives", "true")
  list.searchParams.set("includeItemsFromAllDrives", "true")
  const found = await call(ctx, list)
  const existingId = found.ok ? ((await found.json()) as { files?: { id: string }[] }).files?.[0]?.id : undefined

  const boundary = `kogno-${Date.now().toString(36)}`
  const meta = existingId ? {} : { name: KOGNO_FILE_NAME, parents: [folderId], mimeType: "application/json" }
  const body = [
    `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(meta),
    `--${boundary}`, "Content-Type: application/json", "", serialiseKognoFile(file), `--${boundary}--`, "",
  ].join("\r\n")
  const url = new URL(existingId ? `${UPLOAD}/${encodeURIComponent(existingId)}` : UPLOAD)
  url.searchParams.set("uploadType", "multipart")
  url.searchParams.set("supportsAllDrives", "true")
  url.searchParams.set("fields", "id")
  const res = await call(ctx, url, {
    method: existingId ? "PATCH" : "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  })
  if (!res.ok) await failure(res, "write .kogno.json in this folder", { folderId })
  const data = (await res.json()) as { id: string }
  return { fileId: data.id, updated: !!existingId }
}

/** Moves a folder Kogno may write in to "_Archive" in its parent (created when missing). Never deletes. */
export async function archiveDriveFolder(workspaceId: string, folderId: string): Promise<{ archiveFolderId: string; fromParentId: string }> {
  const ctx = await driveWriteContext(workspaceId)
  const meta = new URL(`${FILES}/${encodeURIComponent(folderId)}`)
  meta.searchParams.set("fields", "id,parents")
  meta.searchParams.set("supportsAllDrives", "true")
  const m = await call(ctx, meta)
  if (!m.ok) await failure(m, "read this folder", { folderId })
  const parentId = ((await m.json()) as { parents?: string[] }).parents?.[0]
  if (!parentId) throw new DriveFolderError("not_accessible", "Kogno can't see where this folder is in Drive.", { folderId })

  const q = new URL(FILES)
  q.searchParams.set("q", `name='${ARCHIVE_FOLDER_NAME}' and '${escapeQ(parentId)}' in parents and mimeType='${DRIVE_MIME.folder}' and trashed=false`)
  q.searchParams.set("fields", "files(id)")
  q.searchParams.set("supportsAllDrives", "true")
  q.searchParams.set("includeItemsFromAllDrives", "true")
  const qr = await call(ctx, q)
  let archiveId = qr.ok ? ((await qr.json()) as { files?: { id: string }[] }).files?.[0]?.id : undefined
  if (!archiveId) archiveId = (await createDriveFolder(workspaceId, ARCHIVE_FOLDER_NAME, parentId)).id

  const move = new URL(`${FILES}/${encodeURIComponent(folderId)}`)
  move.searchParams.set("addParents", archiveId)
  move.searchParams.set("removeParents", parentId)
  move.searchParams.set("supportsAllDrives", "true")
  move.searchParams.set("fields", "id")
  const res = await call(ctx, move, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: "{}" })
  if (!res.ok) await failure(res, `move this folder to ${ARCHIVE_FOLDER_NAME}`, { folderId })
  return { archiveFolderId: archiveId, fromParentId: parentId }
}

/**
 * The folder's path inside My Drive ("Empreendedorismo/Acme"), read by
 * walking its parents (read-only; drive.readonly is enough). Null when Drive
 * can't be read, the folder is in a shared drive, or the chain is too deep.
 */
export async function driveFolderPath(workspaceId: string, folderId: string, maxDepth = 12): Promise<string | null> {
  try {
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { userId: true } })
    if (!ws) return null
    const account = await getGoogleAccount(ws.userId)
    if (!account) return null
    const names: string[] = []
    let id: string | undefined = folderId
    for (let depth = 0; id && depth <= maxDepth; depth++) {
      const url = new URL(`${FILES}/${encodeURIComponent(id)}`)
      url.searchParams.set("fields", "id,name,parents,driveId")
      url.searchParams.set("supportsAllDrives", "true")
      const res = await googleFetch(ws.userId, url, {}, { account })
      if (!res?.ok) return null
      const f = (await res.json()) as { name: string; parents?: string[]; driveId?: string }
      if (f.driveId) return null // shared drive: not under My Drive
      // No parent: My Drive itself — or, for the folder asked about, one only shared with the user.
      if (!f.parents?.length) return depth === 0 ? null : names.reverse().join("/")
      names.push(f.name)
      id = f.parents[0]
    }
    return null
  } catch {
    return null
  }
}
