/**
 * backup-drive.ts
 * Exports all workspace data and uploads to Google Drive folder "Kogno Backups".
 * Designed to be called by the nightly cron job — uses stored OAuth tokens, no active session needed.
 */

import { prisma } from "./prisma"
import { getGoogleToken } from "./google-token"
import { buildWorkspaceExport } from "@/server/services/export"

const BACKUP_FOLDER_NAME = "Kogno Backups"
const RETENTION_DAYS = 30

// ─── Drive helpers ────────────────────────────────────────────────────────────

async function findOrCreateFolder(token: string): Promise<string | null> {
  // Search for existing folder
  const q = `name='${BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`
  const searchRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`,
    { headers: { Authorization: `Bearer ${token}` } }
  )
  if (!searchRes.ok) return null

  const searchData = await searchRes.json()
  if (searchData.files?.length > 0) return searchData.files[0].id

  // Create folder
  const createRes = await fetch("https://www.googleapis.com/drive/v3/files", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: BACKUP_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }),
  })
  if (!createRes.ok) return null

  const folder = await createRes.json()
  return folder.id
}

async function uploadFile(token: string, folderId: string, filename: string, content: string): Promise<boolean> {
  const metadata = JSON.stringify({ name: filename, parents: [folderId] })
  const body = [
    "--boundary\r\n",
    "Content-Type: application/json; charset=UTF-8\r\n\r\n",
    metadata + "\r\n",
    "--boundary\r\n",
    "Content-Type: application/json\r\n\r\n",
    content + "\r\n",
    "--boundary--",
  ].join("")

  const res = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "multipart/related; boundary=boundary",
      },
      body,
    }
  )
  return res.ok
}

async function deleteOldBackups(token: string, folderId: string): Promise<void> {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - RETENTION_DAYS)
  const cutoffStr = cutoff.toISOString()

  const q = `'${folderId}' in parents and trashed=false and createdTime < '${cutoffStr}'`
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,createdTime)`,
    { headers: { Authorization: `Bearer ${token}` } }
  )
  if (!res.ok) return

  const data = await res.json()
  for (const file of data.files ?? []) {
    await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    })
  }
}

// ─── data export ─────────────────────────────────────────────────────────────

async function exportWorkspace(workspaceId: string) {
  // The same full export as Settings → Export your data (L13).
  const { exportedAt, ...rest } = await buildWorkspaceExport(workspaceId)
  return { backupAt: exportedAt, ...rest }
}

// ─── main ─────────────────────────────────────────────────────────────────────

export interface BackupResult {
  success: boolean
  filename?: string
  counts?: Record<string, number>
  error?: string
  skipped?: boolean
  skipReason?: string
}

export async function runBackup(): Promise<BackupResult[]> {
  // Get all workspaces (one per user in current architecture)
  const workspaces = await prisma.workspace.findMany({
    include: { user: { select: { id: true, email: true } } },
  })

  const results: BackupResult[] = []

  for (const workspace of workspaces) {
    try {
      const token = await getGoogleToken(workspace.userId)
      if (!token) {
        results.push({ success: false, skipped: true, skipReason: "No Google token for user", error: workspace.user.email ?? workspace.userId })
        continue
      }

      // Check drive.file scope
      const tokenInfo = await fetch(`https://www.googleapis.com/oauth2/v1/tokeninfo?access_token=${token}`)
      if (tokenInfo.ok) {
        const info = await tokenInfo.json()
        if (!info.scope?.includes("drive.file")) {
          results.push({ success: false, skipped: true, skipReason: "Missing drive.file scope — user needs to re-login", error: workspace.user.email ?? workspace.userId })
          continue
        }
      }

      const folderId = await findOrCreateFolder(token)
      if (!folderId) {
        results.push({ success: false, error: "Failed to find/create Drive folder" })
        continue
      }

      const data = await exportWorkspace(workspace.id)
      const dateStr = new Date().toISOString().slice(0, 10)
      const filename = `kogno-backup-${dateStr}.json`
      const content = JSON.stringify(data, null, 2)

      const uploaded = await uploadFile(token, folderId, filename, content)
      if (!uploaded) {
        results.push({ success: false, error: "Drive upload failed" })
        continue
      }

      // Clean up old backups (fire-and-forget)
      deleteOldBackups(token, folderId).catch(() => {})

      results.push({ success: true, filename, counts: data.counts })
    } catch (err) {
      results.push({ success: false, error: String(err) })
    }
  }

  return results
}
