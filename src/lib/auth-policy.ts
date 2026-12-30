/**
 * auth-policy.ts
 * Who may sign in (AUTH-06). Pure: no database, unit-tested.
 *
 * ALLOWED_EMAILS (comma-separated, case-insensitive) closes the instance to
 * everyone else — both sign-up and sign-in. Unset or empty = open, which is
 * what a fresh self-hosted install wants.
 */

export function parseAllowedEmails(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export function isEmailAllowed(
  email: string | null | undefined,
  raw: string | null | undefined = process.env.ALLOWED_EMAILS,
): boolean {
  const allowed = parseAllowedEmails(raw)
  if (allowed.length === 0) return true
  return !!email && allowed.includes(email.trim().toLowerCase())
}

/** HOME-01: where "/" and signing in land (deep links still return where they were heading). */
export const HOME_PATH = "/today"

/**
 * Only same-origin paths: an absolute or protocol-relative URL as a post-login
 * or post-consent target would make an open redirect. Browsers strip tabs and
 * newlines from URLs and treat "\\" like "/", so "/\t/evil.com" or "/\\evil.com"
 * would leave the site: control characters and backslashes are refused, and
 * the path must resolve to the same origin.
 */
export function safeReturnPath(path: string | null | undefined, fallback = HOME_PATH): string {
  if (!path || !path.startsWith("/") || path.startsWith("//")) return fallback
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return fallback
  try {
    const base = "http://kogno.invalid"
    const url = new URL(path, base)
    if (url.origin !== base) return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}
