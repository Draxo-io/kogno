/**
 * avatar.ts
 * TSK-14 / PPL-01: a person without a photo gets two initials on a colour
 * that is always the same for the same person. Pure module.
 */

/** "Ana Maria Costa" → "AC"; "Fernando" → "FE"; "ana@x.com" → "AN". */
export function initials(name: string): string {
  const clean = name.trim().replace(/@.*$/, "").replace(/[^\p{L}\p{N}\s'-]/gu, " ").trim()
  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/** Background/foreground pairs readable in light and dark themes. */
export const AVATAR_COLORS: { bg: string; fg: string }[] = [
  { bg: "#e0e7ff", fg: "#3730a3" },
  { bg: "#dcfce7", fg: "#166534" },
  { bg: "#fef3c7", fg: "#92400e" },
  { bg: "#fce7f3", fg: "#9d174d" },
  { bg: "#e0f2fe", fg: "#075985" },
  { bg: "#ede9fe", fg: "#5b21b6" },
  { bg: "#ffedd5", fg: "#9a3412" },
  { bg: "#ccfbf1", fg: "#115e59" },
]

/** Stable index into AVATAR_COLORS for a key (the person id, or the name). */
export function avatarColorIndex(key: string): number {
  let h = 0
  for (const ch of key) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return h % AVATAR_COLORS.length
}

export function avatarColor(key: string): { bg: string; fg: string } {
  return AVATAR_COLORS[avatarColorIndex(key)]
}

/** Pixel size requested from the photo hosts: enough for the 18–40 px avatars on retina screens. */
export const AVATAR_PHOTO_PX = 64

/**
 * The URL to load for a stored avatar: Gravatar with `d=404` (no generic
 * silhouette: a missing photo fails, so the initials show) and a small `s`;
 * Google photos at `=s64` instead of their full size. Other URLs as they are.
 */
export function avatarSrc(url: string, px = AVATAR_PHOTO_PX): string {
  let u: URL
  try { u = new URL(url) } catch { return url }
  if (/(^|\.)gravatar\.com$/.test(u.hostname)) {
    u.searchParams.set("d", "404")
    u.searchParams.set("s", String(px))
    return u.toString()
  }
  if (u.hostname.endsWith("googleusercontent.com")) {
    if (u.searchParams.has("sz")) { u.searchParams.set("sz", String(px)); return u.toString() }
    // lh3.googleusercontent.com/…/photo.jpg=s100 or …=s100-c: size suffix on the path
    if (/=s\d+(-[a-z0-9-]+)?$/i.test(u.pathname)) {
      u.pathname = u.pathname.replace(/=s\d+((-[a-z0-9-]+)?)$/i, `=s${px}$1`)
      return u.toString()
    }
    // People API photos (/a/…, /cm/…) take a size suffix; old file-style URLs are left alone.
    const last = u.pathname.split("/").pop() ?? ""
    if (!u.pathname.includes("=") && !last.includes(".")) { u.pathname = `${u.pathname}=s${px}`; return u.toString() }
  }
  return url
}

