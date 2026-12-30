/**
 * The instance's public address, from the environment (no hard-coded host).
 * Precedence: APP_URL, then BETTER_AUTH_URL, then AUTH_URL (the two the auth
 * config reads, see auth.ts), else http://localhost:3000. MCP_PUBLIC_URL
 * overrides it for the remote MCP endpoint only.
 */

export function appUrl(): string {
  const raw = process.env.APP_URL || process.env.BETTER_AUTH_URL || process.env.AUTH_URL || "http://localhost:3000"
  return raw.replace(/\/+$/, "")
}

/** host[:port] of appUrl(). */
export function appHost(): string {
  return new URL(appUrl()).host
}

/** Where MCP clients reach this instance: MCP_PUBLIC_URL, else appUrl(). */
export function mcpPublicUrl(): string {
  return (process.env.MCP_PUBLIC_URL || "").replace(/\/+$/, "") || appUrl()
}

/** Contact address on the public site: SITE_CONTACT_EMAIL, else hello@<host>. */
export function siteContactEmail(): string {
  return process.env.SITE_CONTACT_EMAIL?.trim() || `hello@${new URL(appUrl()).hostname}`
}
