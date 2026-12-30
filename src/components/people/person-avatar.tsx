"use client"

import { useState } from "react"
import { avatarColor, avatarSrc, initials } from "@/lib/avatar"
import { cn } from "@/lib/utils"

/**
 * TSK-14 / PPL-01: the person's photo, or two initials on a colour that is
 * always the same for the same person. A company logo (avatarSource LOGO)
 * sits in a rounded square, so it never reads as the person's face. The name
 * shows on hover.
 */
export function Avatar({
  person,
  size = 20,
  className,
  ring = true,
}: {
  person: { id?: string; name: string; avatarUrl?: string | null; avatarSource?: string | null }
  size?: number
  className?: string
  ring?: boolean
}) {
  // Remember which URL failed: a new photo (Find photo) gets its own chance.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const logo = person.avatarSource === "LOGO"
  const common = cn(
    "inline-flex shrink-0 items-center justify-center overflow-hidden",
    logo ? "rounded-[22%] bg-white" : "rounded-full",
    ring && "ring-2 ring-[var(--card-bg,var(--background))]",
    className,
  )
  if (person.avatarUrl && failedUrl !== person.avatarUrl) {
    const url = person.avatarUrl
    return (
      // eslint-disable-next-line @next/next/no-img-element -- Google Contacts / Gravatar / unavatar photos, any host
      <img src={avatarSrc(url)} alt={person.name} title={person.name} width={size} height={size} onError={() => setFailedUrl(url)}
        loading="lazy" decoding="async" data-avatar-source={person.avatarSource ?? undefined}
        className={common} style={{ width: size, height: size, objectFit: logo ? "contain" : "cover" }} referrerPolicy="no-referrer" />
    )
  }
  const color = avatarColor(person.id ?? person.name)
  return (
    <span title={person.name} aria-label={person.name} className={cn(common, "font-semibold")}
      style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.4)), background: color.bg, color: color.fg }}>
      {initials(person.name)}
    </span>
  )
}

/** Overlapping avatars; from the 4th person on, "+N". */
export function Avatars({
  people,
  max = 3,
  size = 20,
}: {
  people: { id: string; name: string; avatarUrl?: string | null; avatarSource?: string | null }[]
  max?: number
  size?: number
}) {
  if (people.length === 0) return null
  const shown = people.length > max ? people.slice(0, max) : people
  const extra = people.length - shown.length
  return (
    <span className="inline-flex shrink-0 items-center" title={people.map((p) => p.name).join(", ")} data-testid="avatars">
      {shown.map((p, i) => (
        <span key={p.id} style={{ marginLeft: i === 0 ? 0 : -Math.round(size / 3) }}>
          <Avatar person={p} size={size} />
        </span>
      ))}
      {extra > 0 && <span className="ml-1 text-[10.5px] font-medium text-muted-foreground">+{extra}</span>}
    </span>
  )
}
