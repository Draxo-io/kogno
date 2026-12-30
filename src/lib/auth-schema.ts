/**
 * auth-schema.ts
 * Better Auth's tables mapped onto the tables Auth.js created (AUTH-05).
 *
 * Better Auth's field names on the left, the existing Prisma fields on the
 * right. Nothing is copied: existing users, workspaces and Google grants
 * (refresh tokens, scopes) are read in place. The few columns Better Auth
 * needs that Auth.js lacked come from 20261006000001_better_auth.
 * src/lib/__tests__/auth-schema.test.ts checks this mapping against the
 * generated Prisma client with Better Auth's own schema diff.
 */

export const authSchema = {
  user: {
    modelName: "user",
    fields: {
      // Auth.js kept a timestamp in "emailVerified"; Better Auth wants a boolean.
      emailVerified: "isEmailVerified",
    },
  },
  session: {
    modelName: "session",
    fields: {
      token: "sessionToken",
      expiresAt: "expires",
    },
  },
  account: {
    modelName: "account",
    fields: {
      accountId: "providerAccountId",
      providerId: "provider",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
    },
  },
  verification: {
    modelName: "verificationToken",
    fields: {
      value: "token",
      expiresAt: "expires",
    },
  },
} as const

/** Auth.js-era sessions lasted 30 days; keep that. */
export const SESSION_EXPIRES_IN_SEC = 60 * 60 * 24 * 30
