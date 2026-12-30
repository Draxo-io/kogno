import { NextRequest, NextResponse } from "next/server"
import { NO_STORE } from "@/server/context-key"
import { workspaceForContextKey } from "@/server/context-auth"
import { resolveProject } from "@/server/services/project-router"

/**
 * GET /api/context/resolve?path=…|email=…|url=…|slug=… (UNI-05)
 * Bearer context key. Which project a folder (NFC), an address or a link
 * belongs to — slug, aliases, resources and email domains (UNI-04 rules).
 * { project, rule, reason, confirm, candidates, suggestion }.
 */
export async function GET(req: NextRequest) {
  const workspaceId = await workspaceForContextKey(req.headers.get("authorization"))
  if (!workspaceId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const sp = req.nextUrl.searchParams
  const input = { path: sp.get("path"), email: sp.get("email"), url: sp.get("url"), slug: sp.get("slug"), home: sp.get("home") }
  if (!input.path && !input.email && !input.url && !input.slug) {
    return NextResponse.json({ error: "Pass path, email, url or slug" }, { status: 400, headers: NO_STORE })
  }
  return NextResponse.json(await resolveProject(workspaceId, input), { headers: NO_STORE })
}
