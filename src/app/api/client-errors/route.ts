import { NextRequest, NextResponse } from "next/server"
import { reportError } from "../../../../mcp-server/src/error-report"
import { checkRateLimit } from "@/server/rate-limit"
import { clientIp } from "@/server/client-ip"

export const dynamic = "force-dynamic"

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : undefined)

/**
 * POST { name, message, stack, digest, path } — an error the browser caught
 * (the app's error boundary). Forwarded to SENTRY_DSN when it is set, 20 per
 * IP then one every 10 s; always 204 so the page never waits on it (L14).
 */
export async function POST(req: NextRequest) {
  if (!process.env.SENTRY_DSN) return new NextResponse(null, { status: 204 })
  if (!(await checkRateLimit(`ip:${clientIp(req.headers)}`, "clientErrors")).ok) return new NextResponse(null, { status: 204 })
  const b = await req.json().catch(() => null)
  if (b && typeof b === "object") {
    const err = new Error(clip(b.message, 2000) ?? "Unknown browser error")
    err.name = clip(b.name, 100) ?? "Error"
    err.stack = clip(b.stack, 8000)
    // Only the path, never the query string (it can carry search terms).
    const path = clip(b.path, 300)?.split("?")[0]
    await reportError(err, { service: "browser", tags: { route: path ?? "unknown" }, extra: { digest: clip(b.digest, 100) } })
  }
  return new NextResponse(null, { status: 204 })
}
