/**
 * meeting-platform.ts
 * NOT-15: the platform of a call is a name ("Google Meet"), the link is kept apart.
 * Pure module, safe for tests and client code.
 */

const PLATFORMS: { host: RegExp; name: string }[] = [
  { host: /(^|\.)meet\.google\.com$/i, name: "Google Meet" },
  { host: /(^|\.)zoom\.(us|com)$/i, name: "Zoom" },
  { host: /(^|\.)teams\.(microsoft|live)\.com$/i, name: "Teams" },
  { host: /(^|\.)(wa\.me|whatsapp\.com)$/i, name: "WhatsApp" },
  { host: /(^|\.)webex\.com$/i, name: "Webex" },
  { host: /(^|\.)whereby\.com$/i, name: "Whereby" },
]

/** Default chips, after the ones the user already used. */
export const DEFAULT_PLATFORMS = ["Google Meet", "Zoom", "Teams", "WhatsApp"]

export function isUrl(value: string | null | undefined): boolean {
  return !!value && /^https?:\/\//i.test(value.trim())
}

/** "https://meet.google.com/abc-defg-hij" → "Google Meet"; unknown hosts → null. */
export function platformFromLink(link: string | null | undefined): string | null {
  if (!isUrl(link)) return null
  let host: string
  try {
    host = new URL(link!.trim()).hostname
  } catch {
    return null
  }
  return PLATFORMS.find((p) => p.host.test(host))?.name ?? null
}

/**
 * Splits a stored location into platform name and link: the old calendar
 * prompt saved the Meet URL where the platform name belongs.
 */
export function splitPlatform(value: string | null | undefined, link?: string | null): { platform: string | null; link: string | null } {
  if (isUrl(value)) return { platform: platformFromLink(value) ?? "Video call", link: value!.trim() }
  return { platform: value?.trim() || (link ? platformFromLink(link) : null), link: link ?? null }
}

/** Platforms ordered by use, then the defaults; the first one is preselected. */
export function rankPlatforms(used: (string | null | undefined)[]): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const raw of used) {
    const name = splitPlatform(raw).platform
    if (!name || name === "Video call") continue
    const key = [...counts.keys()].find((k) => k.toLowerCase() === name.toLowerCase()) ?? name
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  for (const d of DEFAULT_PLATFORMS) {
    if (![...counts.keys()].some((k) => k.toLowerCase() === d.toLowerCase())) counts.set(d, 0)
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
}
