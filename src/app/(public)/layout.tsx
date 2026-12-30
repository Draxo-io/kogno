import { notFound } from "next/navigation"
import { cloudPlansEnabled } from "@/lib/features"

// Read FEATURE_CLOUD_PLANS per request, not at build time.
export const dynamic = "force-dynamic"

/** Pricing and legal pages exist only when FEATURE_CLOUD_PLANS is on. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  if (!cloudPlansEnabled()) notFound()
  return children
}
