import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { rateLimit } from "@/server/rate-limit"
import { readJson, withServiceErrors } from "@/server/http"
import { resolvePersonAvatar, setManualAvatar } from "@/server/services/avatars"

type Ctx = { params: Promise<{ id: string }> }

/** POST — "Find photo" (PPL-01): Gravatar, unavatar, company logo, now. */
export async function POST(_req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  const limited = await rateLimit(workspaceId, "avatarLookup")
  if (limited) return limited
  return withServiceErrors(async () => NextResponse.json(await resolvePersonAvatar(workspaceId, id)))
}

/** PUT { url } — a photo pasted by hand (kept, never replaced automatically); { url: null } removes it. */
export async function PUT(req: NextRequest, { params }: Ctx) {
  const workspaceId = await getWorkspaceId()
  const { id } = await params
  return withServiceErrors(async () => {
    const b = await readJson(req)
    const url = typeof b.url === "string" && b.url.trim() ? b.url : null
    const p = await setManualAvatar(workspaceId, id, url)
    return NextResponse.json({ avatarUrl: p.avatarUrl, avatarSource: p.avatarSource })
  })
}
