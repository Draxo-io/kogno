"use server"

import { requestGoogleScopes } from "@/lib/google-consent"
import { isGoogleFeature } from "@/lib/google-scopes"
import { getOptionalSession } from "@/lib/session"

/**
 * Server action behind "Connect Google Calendar/Contacts/Drive" buttons:
 * returns the Google consent URL for the feature, or an error the caller shows.
 * The client navigates with `window.location.assign(url)`.
 */
export async function startGoogleConsent(
  feature: string,
  returnTo?: string,
): Promise<{ url: string } | { error: "unauthenticated" | "invalid_feature" | "failed" }> {
  if (!isGoogleFeature(feature)) return { error: "invalid_feature" }
  if (!(await getOptionalSession())) return { error: "unauthenticated" }
  try {
    return { url: await requestGoogleScopes(feature, { returnTo }) }
  } catch {
    return { error: "failed" }
  }
}
