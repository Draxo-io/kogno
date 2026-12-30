import { betterAuth } from "better-auth"
import { prismaAdapter } from "better-auth/adapters/prisma"
import { nextCookies } from "better-auth/next-js"
import { APIError } from "better-auth/api"
import { magicLink } from "better-auth/plugins"
import { prisma } from "./prisma"
import { canAccess } from "./access"
import { authSchema, SESSION_EXPIRES_IN_SEC } from "./auth-schema"
import { GOOGLE_LOGIN_SCOPES } from "./google-scopes"
import { isEmailEnabled, magicLinkMessage, sendMail } from "./mailer"

/** Error code the login page shows as "this account isn't allowed". */
export const EMAIL_NOT_ALLOWED = "EMAIL_NOT_ALLOWED"

// Thrown from the hooks, an APIError makes the OAuth callback redirect to the
// sign-in's errorCallbackURL with ?error=EMAIL_NOT_ALLOWED.
function refuse(): never {
  throw new APIError("FORBIDDEN", {
    code: EMAIL_NOT_ALLOWED,
    message: "This account is not allowed to sign in to this Kogno instance.",
  })
}

/** Sign-in links last 15 minutes (Better Auth's default of 5 is short for webmail). */
export const MAGIC_LINK_EXPIRES_IN_SEC = 15 * 60

/** Google sign-in is offered when its OAuth client is configured. */
export function isGoogleLoginEnabled(): boolean {
  return !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET
}

/** Email sign-in (magic link) is offered when SMTP_URL is set (see mailer.ts). */
export const isEmailLoginEnabled = isEmailEnabled

/**
 * Sends the sign-in email. Addresses that may not sign in (ALLOWED_EMAILS, or
 * the waitlist with FEATURE_WAITLIST_ACCESS) get nothing: the instance doesn't
 * email strangers, and the page shows "not allowed".
 */
export async function sendMagicLinkEmail({ email, url }: { email: string; url: string }) {
  if (!(await canAccess(email))) refuse()
  await sendMail(magicLinkMessage(email, url, MAGIC_LINK_EXPIRES_IN_SEC / 60))
}

/**
 * Better Auth (AUTH-05): Google and/or email (magic link) sign-in.
 *
 * - Google is optional (GOOGLE_CLIENT_ID/SECRET); without it there is no
 *   Calendar, Contacts or Drive integration either.
 * - Email sign-in needs SMTP_URL. The link verifies the address, so it signs in
 *   the same user a Google login with that email would.
 * - Sign-in asks Google for identity scopes only; Calendar/Contacts/Drive are
 *   requested per integration with requestGoogleScopes() (AUTH-01).
 * - ALLOWED_EMAILS closes sign-up and sign-in to everyone else (AUTH-06);
 *   FEATURE_WAITLIST_ACCESS also lets invited waitlist entries in (L12, access.ts).
 * - Tables are the Auth.js ones, mapped in auth-schema.ts.
 * - Secret: BETTER_AUTH_SECRET, falling back to the existing AUTH_SECRET
 *   (Better Auth reads both). URL: BETTER_AUTH_URL, falling back to AUTH_URL.
 */
export const auth = betterAuth({
  baseURL: process.env.BETTER_AUTH_URL || process.env.AUTH_URL || undefined,
  secret: process.env.BETTER_AUTH_SECRET || process.env.AUTH_SECRET || undefined,
  database: prismaAdapter(prisma, { provider: "postgresql" }),
  ...authSchema,
  session: {
    ...authSchema.session,
    expiresIn: SESSION_EXPIRES_IN_SEC,
    // A signed copy of the session in a cookie for 5 minutes: most requests
    // skip the session lookup. Access (canAccess) is still checked on every
    // request by getOptionalSession() (src/lib/session.ts).
    cookieCache: { enabled: true, maxAge: 300 },
  },
  account: {
    ...authSchema.account,
    // Integrations add scopes to the Google account the user signed in with.
    accountLinking: { enabled: true, trustedProviders: ["google"] },
  },
  socialProviders: isGoogleLoginEnabled() ? {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      scope: [...GOOGLE_LOGIN_SCOPES],
      // A refresh token for the background jobs (calendar minutes, Meet import,
      // backups). Google only returns one with consent, so ask every time.
      accessType: "offline",
      prompt: "select_account consent",
    },
  } : {},
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          if (!(await canAccess(user.email))) refuse()
        },
        after: async (user) => {
          // Every user gets exactly one workspace.
          await prisma.workspace.upsert({
            where: { userId: user.id },
            create: { userId: user.id },
            update: {},
          })
        },
      },
    },
    session: {
      create: {
        // Existing users removed from ALLOWED_EMAILS (or un-invited) can no longer sign in.
        before: async (session) => {
          const user = await prisma.user.findUnique({
            where: { id: session.userId },
            select: { email: true },
          })
          if (!(await canAccess(user?.email))) refuse()
        },
      },
    },
  },
  // Lets server actions (sign-in, sign-out, link) set and clear cookies.
  plugins: [
    // Without SMTP_URL the endpoints don't exist at all (nothing to send with).
    ...(isEmailLoginEnabled() ? [magicLink({
      expiresIn: MAGIC_LINK_EXPIRES_IN_SEC,
      // Only the hash is stored: a database read doesn't hand out sign-ins.
      storeToken: "hashed",
      sendMagicLink: sendMagicLinkEmail,
    })] : []),
    nextCookies(),
  ],
})

export type Auth = typeof auth
