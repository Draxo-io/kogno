import { headers } from "next/headers"
import { auth, isGoogleLoginEnabled } from "./auth"
import { safeReturnPath } from "./auth-policy"
import { scopesForFeature, type GoogleFeature } from "./google-scopes"

/**
 * The Google consent URL that adds `feature`'s scopes to the signed-in user's
 * Google account (incremental authorization). After consenting, Google sends
 * the user back through /api/auth/callback/google, Better Auth stores the new
 * tokens and merged scopes on the existing Account row, and the browser lands
 * on `returnTo`.
 *
 * Must run in a server action or route handler: it sets the OAuth state cookie.
 * Throws when there is no session, or when this instance has no Google OAuth
 * client (GOOGLE_CLIENT_ID/SECRET unset): the integrations need one.
 */
export async function requestGoogleScopes(
  feature: GoogleFeature,
  opts: { returnTo?: string } = {},
): Promise<string> {
  if (!isGoogleLoginEnabled()) {
    throw new Error("Google isn't configured on this instance: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.")
  }
  const returnTo = safeReturnPath(opts.returnTo)
  const errorURL = new URL(returnTo, "http://x")
  errorURL.searchParams.set("google_error", feature)
  const { url } = await auth.api.linkSocialAccount({
    headers: await headers(),
    body: {
      provider: "google",
      scopes: scopesForFeature(feature),
      callbackURL: returnTo,
      errorCallbackURL: errorURL.pathname + errorURL.search,
      disableRedirect: true,
    },
  })
  return url
}
