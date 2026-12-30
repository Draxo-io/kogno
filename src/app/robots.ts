import type { MetadataRoute } from "next"
import { appUrl } from "@/lib/app-url"
import { publicSiteEnabled } from "@/lib/features"

export const dynamic = "force-dynamic"

/** Only the landing page is for search engines; a private instance asks to be left out. */
export default function robots(): MetadataRoute.Robots {
  if (!publicSiteEnabled()) return { rules: { userAgent: "*", disallow: "/" } }
  return { rules: { userAgent: "*", allow: ["/$", "/screenshots/", "/icons/", "/_next/static/"], disallow: "/" }, sitemap: `${appUrl()}/sitemap.xml` }
}
