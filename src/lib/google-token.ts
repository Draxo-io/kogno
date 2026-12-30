/**
 * google-token.ts
 * The single implementation of Google access-token refresh (AUD-23).
 *
 * Resolves a usable Google access token for a user, refreshing it when stale,
 * and retries a Google API call once with a fresh token on 401. Works without
 * an active session, so cron jobs use it too. Every route and job that talks
 * to a Google API goes through here.
 */

import { prisma } from "./prisma"
import { parseScopes } from "./google-scopes"

export type GoogleAccount = NonNullable<Awaited<ReturnType<typeof getGoogleAccount>>>

export async function getGoogleAccount(userId: string) {
  return prisma.account.findFirst({
    where: { userId, provider: "google" },
    select: { access_token: true, refresh_token: true, accessTokenExpiresAt: true, scope: true },
  })
}

/**
 * True when the stored grant covers `scope` (otherwise ask for it with
 * requestGoogleScopes). Reads both comma- (Better Auth) and space-separated
 * (Auth.js) scope lists.
 */
export function hasScope(accountScope: string | null | undefined, scope: string): boolean {
  return parseScopes(accountScope).includes(scope)
}

/**
 * Exchanges the stored refresh token for a new access token and persists it
 * (with its expiry, and the refresh token if Google rotated it).
 * Returns null when there is no refresh token or Google refuses.
 */
export async function refreshGoogleToken(userId: string): Promise<string | null> {
  const account = await getGoogleAccount(userId)
  if (!account?.refresh_token) return null

  let data: { access_token?: string; expires_in?: number; refresh_token?: string; scope?: string }
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID!,
        client_secret: process.env.GOOGLE_CLIENT_SECRET!,
        refresh_token: account.refresh_token,
        grant_type: "refresh_token",
      }),
    })
    if (!res.ok) return null
    data = await res.json()
  } catch {
    return null
  }
  if (!data.access_token) return null

  await prisma.account.updateMany({
    where: { userId, provider: "google" },
    data: {
      access_token: data.access_token,
      accessTokenExpiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000),
      ...(data.refresh_token && { refresh_token: data.refresh_token }),
      // What Google actually grants now, not what was once asked: a later
      // consent can replace the grant (02/12/2026: asking for calendar.events
      // left a token without Drive, and the Picker failed with a bare 403).
      ...(data.scope && { scope: parseScopes(data.scope).join(",") }),
    },
  })
  return data.access_token
}

/**
 * A Google access token for the user: the stored one while it is valid for at
 * least `minValiditySec` more seconds, otherwise a refreshed one. Falls back to
 * the stored token when the refresh fails (the call may still succeed).
 */
export async function getGoogleToken(
  userId: string,
  opts: { minValiditySec?: number; account?: GoogleAccount | null } = {},
): Promise<string | null> {
  // A caller that already read the account (e.g. to check its scopes) passes it.
  const account = opts.account !== undefined ? opts.account : await getGoogleAccount(userId)
  if (!account) return null

  const margin = (opts.minValiditySec ?? 60) * 1000
  const expiresAt = account.accessTokenExpiresAt?.getTime()
  if (account.access_token && (!expiresAt || expiresAt > Date.now() + margin)) {
    return account.access_token
  }
  return (await refreshGoogleToken(userId)) ?? account.access_token
}

/**
 * fetch() against a Google API with the user's token. On 401 the token is
 * refreshed and the request retried once. Returns null when the user has no
 * usable token at all.
 */
export async function googleFetch(
  userId: string,
  url: string | URL,
  init: RequestInit = {},
  opts: { account?: GoogleAccount | null } = {},
): Promise<Response | null> {
  const token = await getGoogleToken(userId, { account: opts.account })
  if (!token) return null
  const call = (t: string) =>
    fetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${t}` } })

  const res = await call(token)
  if (res.status !== 401) return res
  const fresh = await refreshGoogleToken(userId)
  return fresh ? call(fresh) : res
}
