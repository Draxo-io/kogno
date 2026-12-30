import { NextResponse } from "next/server"

// The build the server is running. Compared by VersionWatcher in the browser.
export const dynamic = "force-dynamic"

export function GET() {
  return NextResponse.json(
    { buildId: process.env.NEXT_PUBLIC_BUILD_ID ?? null },
    { headers: { "Cache-Control": "no-store" } },
  )
}
