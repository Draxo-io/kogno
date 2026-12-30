/**
 * The per-workspace context API key (Settings → Connect Claude Code), sent as
 * `Authorization: Bearer <key>`. Query strings end up in proxy and access
 * logs, so the briefing endpoint no longer accepts ?key=.
 *
 * Stored in clear in Workspace.contextApiKey; hashing it needs a migration
 * (not done yet).
 */
export function bearerKey(authorization: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? "")
  if (!m) return null
  const key = m[1]
  // Generated keys are "ms_" + 48 hex characters; refuse obvious junk before
  // it reaches the database.
  return key.length >= 16 && key.length <= 128 ? key : null
}

/** Responses that carry the key must not be stored by browsers or proxies. */
export const NO_STORE = { "Cache-Control": "no-store" } as const
