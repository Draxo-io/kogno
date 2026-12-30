/**
 * google-scopes.ts
 * Which Google scopes each integration needs (AUTH-01, incremental consent).
 *
 * Signing in asks Google only for the identity scopes. Calendar, Contacts and
 * Drive are requested when the user turns that integration on, through
 * `requestGoogleScopes()` (src/lib/google-consent.ts). Google merges the new
 * grant with the earlier ones (include_granted_scopes), and Better Auth merges
 * them into `Account.scope`.
 *
 * Pure module: no database, safe to import from tests and client code.
 */

const G = "https://www.googleapis.com/auth/"

/** Requested at sign-in. Better Auth's Google provider adds these by default too. */
export const GOOGLE_LOGIN_SCOPES = ["openid", "email", "profile"] as const

export const GOOGLE_FEATURE_SCOPES = {
  /** Meeting-minutes prompt and calendar-linked notes. */
  calendar: [`${G}calendar.readonly`],
  /** Creating events on the primary calendar (MCP create_calendar_event). Asked separately. */
  calendarWrite: [`${G}calendar.events`],
  /** Contact lookup and sync (own contacts and "other contacts"). */
  contacts: [`${G}contacts.readonly`, `${G}contacts.other.readonly`],
  /** Writing back to Google Contacts (e.g. photos). Asked separately, later. */
  contactsWrite: [`${G}contacts`],
  /** Google Picker, Meet/Gemini notes import and Drive backups. */
  drive: [`${G}drive.readonly`, `${G}drive.file`],
} as const satisfies Record<string, readonly string[]>

export type GoogleFeature = keyof typeof GOOGLE_FEATURE_SCOPES

export function isGoogleFeature(value: unknown): value is GoogleFeature {
  return typeof value === "string" && Object.hasOwn(GOOGLE_FEATURE_SCOPES, value)
}

/**
 * The scopes stored on an account. Better Auth stores them comma-separated;
 * rows written by Auth.js used Google's space-separated form — both are read.
 */
export function parseScopes(scope: string | null | undefined): string[] {
  return (scope ?? "").split(/[\s,]+/).filter(Boolean)
}

export function scopesForFeature(feature: GoogleFeature): string[] {
  return [...GOOGLE_FEATURE_SCOPES[feature]]
}

/** The scopes `feature` still needs, given the account's stored grant. */
export function missingScopes(feature: GoogleFeature, granted: string | null | undefined): string[] {
  const have = new Set(parseScopes(granted))
  return scopesForFeature(feature).filter((s) => !have.has(s))
}

export function hasFeatureScopes(feature: GoogleFeature, granted: string | null | undefined): boolean {
  return missingScopes(feature, granted).length === 0
}
