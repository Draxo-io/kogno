import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

export const dynamic = "force-dynamic"

/** GET /api/health — 200 when the app can reach its database, 503 otherwise. For uptime monitors (L14). */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ ok: false, error: "database unreachable" }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }
}
