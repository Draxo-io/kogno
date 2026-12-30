/**
 * Instance feature flags, read from the environment on each call.
 *
 * FEATURE_HEALTH_MILESTONES — health milestones (medication lines, doses,
 * appointments). On by default, for self-hosting; the hosted cloud sets it to
 * "false" so it never stores health data.
 *
 * FEATURE_PUBLIC_SITE — the landing page at "/" for visitors without a session,
 * and the robots/sitemap entries for it. Off by default: a self-hosted
 * instance sends visitors to /login. kogno.app sets it to "true".
 *
 * FEATURE_CLOUD_PLANS — on top of the public site: the hosted plans (/pricing,
 * the waitlist, /privacy, /terms). Off until the hosted version is on offer.
 */

const OFF = new Set(["false", "0", "off", "no"])

export function healthMilestonesEnabled(): boolean {
  const v = process.env.FEATURE_HEALTH_MILESTONES?.trim().toLowerCase()
  return !v || !OFF.has(v)
}

const ON = new Set(["true", "1", "on", "yes"])

export function publicSiteEnabled(): boolean {
  return ON.has(process.env.FEATURE_PUBLIC_SITE?.trim().toLowerCase() ?? "")
}

/** Plans, waitlist and legal pages; they need the public site too. */
export function cloudPlansEnabled(): boolean {
  return publicSiteEnabled() && ON.has(process.env.FEATURE_CLOUD_PLANS?.trim().toLowerCase() ?? "")
}

/** Pages a visitor without a session may open when the public site is on. */
export const PUBLIC_SITE_PATHS = ["/", "/pricing", "/privacy", "/terms"]

export function isPublicSitePath(pathname: string): boolean {
  return PUBLIC_SITE_PATHS.includes(pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname)
}

/**
 * Who runs the instance and where to write, for the privacy and terms pages.
 * SITE_OPERATOR is the legal name ("Jane Doe, a sole trader based in Portugal");
 * SITE_CONTACT_EMAIL defaults to hello@<APP_URL host>.
 */
export function siteOperator(): string {
  return process.env.SITE_OPERATOR?.trim() || "the operator of this instance"
}

export const HEALTH_MILESTONES_OFF = "Health milestones are turned off on this instance"
