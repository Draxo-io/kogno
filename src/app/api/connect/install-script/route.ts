import { NextRequest, NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { bearerKey, NO_STORE } from "@/server/context-key"
import { kognoHookScript } from "@/lib/claude-hook-script"

// Public endpoint — returns the hook shell script pre-filled with the user's key,
// validated against stored workspace keys. Send it as `Authorization: Bearer
// <key>`; ?key= still works because the Settings page's copy-paste command
// uses it (src/components/settings/connect-claude-view.tsx).
export async function GET(req: NextRequest) {
  const key = bearerKey(req.headers.get("authorization")) ?? req.nextUrl.searchParams.get("key") ?? ""
  if (!key) return new NextResponse("Missing key", { status: 400, headers: NO_STORE })

  const ws = await prisma.workspace.findFirst({
    where: { contextApiKey: key },
    select: { id: true },
  })
  if (!ws) return new NextResponse("Invalid key", { status: 401, headers: NO_STORE })

  const appUrl = req.nextUrl.origin
  // The key is interpolated into a shell script: only the generated format.
  if (!/^[A-Za-z0-9_-]+$/.test(key)) return new NextResponse("Invalid key", { status: 401, headers: NO_STORE })

  // UNI-05: the project-aware hook (scripts/claude/kogno-context.sh) with
  // this workspace's key and the app's URL written in.
  const script = kognoHookScript({ key, url: appUrl })

  return new NextResponse(script, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": 'attachment; filename="kogno-context.sh"',
      ...NO_STORE,
    },
  })
}
