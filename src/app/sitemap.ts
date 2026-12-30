import type { MetadataRoute } from "next"
import { appUrl } from "@/lib/app-url"
import { publicSiteEnabled } from "@/lib/features"

export const dynamic = "force-dynamic"

export default function sitemap(): MetadataRoute.Sitemap {
  return publicSiteEnabled() ? [{ url: `${appUrl()}/` }] : []
}
