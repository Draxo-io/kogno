/**
 * project-resources.ts
 * PRJ-02 / UNI-02: the typed resources of a project (folders and links).
 * Pure module, shared by the service, the API and the project page.
 */

export const RESOURCE_TYPES = [
  "DRIVE_FOLDER",
  "CLOUD_FOLDER",
  "GIT_REPO",
  "LOCAL_FOLDER",
  "URL",
  "INFRA_SERVICE",
  "GRIST_DOC",
  "GMAIL_LABEL",
  "WHATSAPP_GROUP",
] as const
export type ResourceType = (typeof RESOURCE_TYPES)[number]

export function isResourceType(v: unknown): v is ResourceType {
  return typeof v === "string" && (RESOURCE_TYPES as readonly string[]).includes(v)
}

/**
 * What each type needs: a link (`url`), a plain value (a local path, a Gmail
 * label) or either. Folders are the visible default of the section.
 */
export const RESOURCE_META: Record<ResourceType, { label: string; input: "url" | "value" | "either"; folder: boolean; placeholder: string }> = {
  DRIVE_FOLDER: { label: "Google Drive folder", input: "url", folder: true, placeholder: "https://drive.google.com/drive/folders/…" },
  CLOUD_FOLDER: { label: "Cloud folder (OneDrive, Dropbox…)", input: "url", folder: true, placeholder: "https://onedrive.live.com/…" },
  GIT_REPO: { label: "Git repository", input: "url", folder: false, placeholder: "https://github.com/owner/repo" },
  LOCAL_FOLDER: { label: "Local folder / Claude Code", input: "value", folder: false, placeholder: "~/projects/my-app" },
  URL: { label: "Website or link", input: "url", folder: false, placeholder: "https://…" },
  INFRA_SERVICE: { label: "Infra service", input: "either", folder: false, placeholder: "https://service.example.com or a service name" },
  GRIST_DOC: { label: "Grist document", input: "url", folder: false, placeholder: "https://grist…/doc/…" },
  GMAIL_LABEL: { label: "Gmail label", input: "value", folder: false, placeholder: "Clients/Acme" },
  WHATSAPP_GROUP: { label: "WhatsApp group", input: "either", folder: false, placeholder: "https://chat.whatsapp.com/… or the group name" },
}

/** The Drive folder id in a folder link (…/folders/<id>, ?id=<id>), or null. */
export function driveFolderId(url: string | null | undefined): string | null {
  if (!url) return null
  const m = url.match(/\/folders\/([A-Za-z0-9_-]{10,})/) ?? url.match(/[?&]id=([A-Za-z0-9_-]{10,})/)
  return m ? m[1] : null
}

/** The type a pasted link most likely is (folders first: the section's default). */
export function detectResourceType(input: string): ResourceType {
  const v = input.trim()
  if (/^(~|\/|[A-Za-z]:\\)/.test(v)) return "LOCAL_FOLDER"
  let host = ""
  try { host = new URL(v).hostname.toLowerCase() } catch { return "URL" }
  if (/(^|\.)(drive|docs)\.google\.com$/.test(host)) return "DRIVE_FOLDER"
  if (/onedrive\.live\.com$|sharepoint\.com$|(^|\.)1drv\.ms$|dropbox\.com$|box\.com$|icloud\.com$/.test(host)) return "CLOUD_FOLDER"
  if (/(^|\.)(github\.com|gitlab\.com|bitbucket\.org)$/.test(host)) return "GIT_REPO"
  if (/(^|\.)chat\.whatsapp\.com$/.test(host)) return "WHATSAPP_GROUP"
  if (/grist/.test(host)) return "GRIST_DOC"
  if (/(^|\.)mail\.google\.com$/.test(host)) return "GMAIL_LABEL"
  return "URL"
}

/** A label when none was given: the repo's "owner/repo", the host, the path's last folder… */
export function defaultResourceLabel(type: ResourceType, url?: string | null, value?: string | null): string | null {
  if (value && !url) {
    if (type === "LOCAL_FOLDER") return value.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || value
    return value
  }
  if (!url) return null
  try {
    const u = new URL(url)
    if (type === "GIT_REPO") return u.pathname.replace(/^\/|\.git$|\/$/g, "") || u.hostname
    if (type === "DRIVE_FOLDER" || type === "CLOUD_FOLDER") return null // the folder's real name is looked up
    return u.hostname.replace(/^www\./, "") + (u.pathname !== "/" ? u.pathname.replace(/\/$/, "") : "")
  } catch {
    return url
  }
}

/** Where the "open" button of a resource goes, if anywhere. */
export function resourceHref(r: { type: string; url?: string | null }): string | null {
  if (r.url && /^https?:\/\//i.test(r.url)) return r.url
  return null
}
