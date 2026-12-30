import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { HOME_PATH } from "@/lib/auth-policy"
import { appUrl } from "@/lib/app-url"
import { cloudPlansEnabled, publicSiteEnabled } from "@/lib/features"
import { getOptionalSession } from "@/lib/session"
import { Landing } from "@/components/public/landing"

// Read FEATURE_PUBLIC_SITE per request, not at build time.
export const dynamic = "force-dynamic"

const TITLE = "Kogno, the open source second brain for meetings and the tasks they create"
const DESCRIPTION =
  "Prepare the agenda, take the minutes and write down the tasks on one screen. Each task links back to its meeting. Self-hosted, with a native MCP server for Claude."

export function generateMetadata(): Metadata {
  if (!publicSiteEnabled()) return {}
  const url = appUrl()
  return {
    metadataBase: new URL(url),
    title: TITLE,
    description: DESCRIPTION,
    alternates: { canonical: "/" },
    openGraph: { title: TITLE, description: DESCRIPTION, url, siteName: "Kogno", type: "website", images: ["/screenshots/meeting.png"] },
    twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: ["/screenshots/meeting.png"] },
  }
}

/**
 * HOME-01: the app opens on Today. Visitors without a session see the
 * landing page when the public site is on, else the login page.
 */
export default async function Home({ searchParams }: { searchParams?: Promise<{ waitlist?: string }> } = {}) {
  if (!publicSiteEnabled() || (await getOptionalSession())) redirect(HOME_PATH)
  const { waitlist } = (await searchParams) ?? {}
  return <Landing plans={cloudPlansEnabled()} waitlist={waitlist} />
}
