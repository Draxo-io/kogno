/**
 * legacy-session.ts
 * Keeps Auth.js-era sign-ins alive after the move to Better Auth.
 *
 * Both libraries keep database sessions in the same "Session" table (Better
 * Auth's `token` is mapped to "sessionToken"), so an existing row is already a
 * valid Better Auth session — only the cookie differs: Auth.js stored the raw
 * token in `authjs.session-token`, Better Auth expects it HMAC-signed in
 * `better-auth.session_token`. src/proxy.ts re-issues the cookie once.
 *
 * Edge-safe (Web Crypto only), no database.
 */

export const LEGACY_SESSION_COOKIES = ["__Secure-authjs.session-token", "authjs.session-token"] as const

/**
 * Auth.js database-session tokens are UUIDs; only those are re-signed. The
 * bridge can go once the last Auth.js session has expired (30 days after the
 * Better Auth deploy).
 */
export function isLegacySessionToken(value: string | undefined): value is string {
  return !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

const SESSION_COOKIE = "better-auth.session_token"

export function authSecret(): string {
  return process.env.BETTER_AUTH_SECRET || process.env.AUTH_SECRET || ""
}

/** Mirrors Better Auth's choice of the `__Secure-` prefix. */
export function sessionCookieName(baseURL = process.env.BETTER_AUTH_URL || process.env.AUTH_URL): string {
  const secure = baseURL ? baseURL.startsWith("https://") : process.env.NODE_ENV === "production"
  return secure ? `__Secure-${SESSION_COOKIE}` : SESSION_COOKIE
}

/**
 * The cookie value Better Auth accepts for `token`: `token.base64(HMAC-SHA256)`
 * (better-call's signed-cookie format). Not URI-encoded: Next's cookie API
 * encodes it when serialising, as better-call does.
 */
export async function signSessionToken(token: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(token)))
  return `${token}.${btoa(String.fromCharCode(...sig))}`
}
