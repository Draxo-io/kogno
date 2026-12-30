/** Who may use the MCP server: the same rules as the app. No imports, so the app's tests can load it. */

/**
 * ALLOWED_EMAILS (AUTH-06), same rule as the app's src/lib/auth-policy.ts:
 * comma-separated, case-insensitive; unset or empty = open. Checked on every
 * token use, so removing someone from the list cuts their MCP access too.
 */
export function isEmailAllowed(email: string | null | undefined, raw: string | undefined = process.env.ALLOWED_EMAILS): boolean {
  const allowed = (raw ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (allowed.length === 0) return true;
  return !!email && allowed.includes(email.trim().toLowerCase());
}

/**
 * L12, same rule as the app's src/lib/access.ts: with FEATURE_WAITLIST_ACCESS
 * on, only ALLOWED_EMAILS and invited waitlist entries get in (an empty list
 * doesn't open the instance then).
 */
export function isAccessAllowed(
  email: string | null | undefined,
  waitlistStatus: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  const waitlistMode = ["true", "1", "on", "yes"].includes(env.FEATURE_WAITLIST_ACCESS?.trim().toLowerCase() ?? "");
  if (!waitlistMode) return isEmailAllowed(email, env.ALLOWED_EMAILS);
  if (!email) return false;
  const listed = (env.ALLOWED_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).includes(email.trim().toLowerCase());
  return listed || waitlistStatus === "invited";
}
