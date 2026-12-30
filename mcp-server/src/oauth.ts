/**
 * oauth.ts
 * OAuth 2.1 authorization server for the remote MCP endpoint, so claude.ai —
 * and through it the Claude mobile apps and CarPlay voice — can connect.
 *
 * The protocol mechanics (metadata, dynamic client registration, PKCE checks,
 * error responses) come from the MCP SDK's router. This file only decides
 * where the state lives — Postgres, shared with the Next.js app — and hands
 * the "who is the user?" step to the app, which already knows them through
 * their Google sign-in. No second password to manage.
 */

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Response } from "express";
import type { AuthorizationParams, OAuthServerProvider } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { query } from "./db.js";
import { isAccessAllowed } from "./access.js";

const ACCESS_TTL_S = 60 * 60; // 1 hour — the client refreshes silently
const REFRESH_TTL_S = 90 * 24 * 60 * 60; // 90 days without having to reconnect
const REQUEST_TTL_S = 10 * 60; // time allowed to get through the consent screen

// Tokens and codes are stored hashed, so a database leak doesn't hand out access.
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

// The workspace owner's email and their waitlist entry's status, for isAccessAllowed.
const OWNER_ACCESS_JOIN = `JOIN "User" u ON u.id = w."userId"
         LEFT JOIN "WaitlistEntry" wl ON wl.email = LOWER(u.email)`;

async function workspaceAllowed(workspaceId: string): Promise<boolean> {
  const rows = await query<{ email: string | null; waitlist: string | null }>(
    `SELECT u.email, wl.status AS waitlist FROM "Workspace" w ${OWNER_ACCESS_JOIN} WHERE w.id = $1 AND w."deletionRequestedAt" IS NULL`,
    [workspaceId],
  );
  // No row: the workspace is gone or its deletion was requested (L13).
  if (!rows[0]) return false;
  return isAccessAllowed(rows[0].email, rows[0].waitlist);
}

/**
 * Issues an access token, plus a new refresh token — or, on a refresh,
 * hands back the refresh token that was presented (it stays valid).
 */
async function issueTokens(
  clientId: string,
  workspaceId: string,
  scopes: string,
  resource: string | null,
  existingRefreshToken?: string,
): Promise<OAuthTokens> {
  const accessToken = newSecret("kat");
  const refreshToken = existingRefreshToken ?? newSecret("krt");
  await query(
    `INSERT INTO "McpOAuthToken" (id, "tokenHash", kind, "clientId", "workspaceId", scopes, resource, "expiresAt")
     VALUES ($1, $2, 'access', $3, $4, $5, $6, NOW() + make_interval(secs => $7))`,
    [randomUUID(), sha256(accessToken), clientId, workspaceId, scopes, resource, ACCESS_TTL_S],
  );
  if (!existingRefreshToken) {
    await query(
      `INSERT INTO "McpOAuthToken" (id, "tokenHash", kind, "clientId", "workspaceId", scopes, resource, "expiresAt")
       VALUES ($1, $2, 'refresh', $3, $4, $5, $6, NOW() + make_interval(secs => $7))`,
      [randomUUID(), sha256(refreshToken), clientId, workspaceId, scopes, resource, REFRESH_TTL_S],
    );
  }
  return {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: ACCESS_TTL_S,
    refresh_token: refreshToken,
    ...(scopes ? { scope: scopes } : {}),
  };
}

export function createOAuthProvider(consentUrl: string): OAuthServerProvider {
  const clientsStore: OAuthRegisteredClientsStore = {
    async getClient(clientId) {
      const rows = await query<{ metadata: OAuthClientInformationFull }>(
        `SELECT metadata FROM "McpOAuthClient" WHERE "clientId" = $1`,
        [clientId],
      );
      return rows[0]?.metadata;
    },
    async registerClient(client) {
      // The SDK has already assigned client_id / client_id_issued_at at runtime,
      // even though the parameter type leaves them out.
      const full = client as OAuthClientInformationFull;
      await query(`INSERT INTO "McpOAuthClient" ("clientId", metadata) VALUES ($1, $2)`, [
        full.client_id,
        JSON.stringify(full),
      ]);
      return full;
    },
  };

  return {
    get clientsStore() {
      return clientsStore;
    },

    async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) {
      // Park the request and send the browser to the app, where the user is
      // identified by their existing Google session and approves or refuses.
      const id = randomUUID();
      await query(
        `INSERT INTO "McpOAuthRequest" (id, "clientId", "redirectUri", "codeChallenge", state, scopes, resource, "expiresAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() + make_interval(secs => $8))`,
        [
          id, client.client_id, params.redirectUri, params.codeChallenge, params.state ?? null,
          (params.scopes ?? []).join(" "), params.resource?.href ?? null, REQUEST_TTL_S,
        ],
      );
      res.redirect(`${consentUrl}?request=${encodeURIComponent(id)}`);
    },

    async challengeForAuthorizationCode(client, authorizationCode) {
      const rows = await query<{ codeChallenge: string }>(
        `SELECT "codeChallenge" FROM "McpOAuthRequest"
         WHERE "codeHash" = $1 AND "clientId" = $2 AND "usedAt" IS NULL AND "codeExpiresAt" > NOW()`,
        [sha256(authorizationCode), client.client_id],
      );
      if (!rows[0]) throw new InvalidGrantError("Invalid or expired authorization code");
      return rows[0].codeChallenge;
    },

    async exchangeAuthorizationCode(client, authorizationCode, _codeVerifier, redirectUri, resource) {
      // Consume the code atomically so it can never be exchanged twice.
      const rows = await query<{ workspaceId: string; scopes: string; resource: string | null; redirectUri: string }>(
        `UPDATE "McpOAuthRequest" SET "usedAt" = NOW()
         WHERE "codeHash" = $1 AND "clientId" = $2 AND "usedAt" IS NULL
           AND "codeExpiresAt" > NOW() AND "workspaceId" IS NOT NULL
         RETURNING "workspaceId", scopes, resource, "redirectUri"`,
        [sha256(authorizationCode), client.client_id],
      );
      const approved = rows[0];
      if (!approved) throw new InvalidGrantError("Invalid or expired authorization code");
      if (redirectUri && redirectUri !== approved.redirectUri) {
        throw new InvalidGrantError("redirect_uri does not match the authorization request");
      }
      if (!(await workspaceAllowed(approved.workspaceId))) {
        throw new InvalidGrantError("This account is not allowed on this Kogno instance");
      }
      return issueTokens(client.client_id, approved.workspaceId, approved.scopes, resource?.href ?? approved.resource);
    },

    async exchangeRefreshToken(client, refreshToken, _scopes, resource) {
      // Refresh tokens are reusable (not single-use) and slide: each use keeps
      // the same token for another REFRESH_TTL_S. Rotation broke the connector:
      // claude.ai shares one connection across many chats, and when one of
      // them refreshed and another then used the previous token, that token was
      // already spent — every call failed with 401 until a manual reconnect
      // (15/10/2026, a milestone could not be saved). Only an explicit revoke
      // or 90 days without use ends a refresh token now.
      const rows = await query<{ workspaceId: string; scopes: string; resource: string | null }>(
        `UPDATE "McpOAuthToken" SET "expiresAt" = NOW() + make_interval(secs => $3)
         WHERE "tokenHash" = $1 AND kind = 'refresh' AND "clientId" = $2
           AND "revokedAt" IS NULL AND "expiresAt" > NOW()
         RETURNING "workspaceId", scopes, resource`,
        [sha256(refreshToken), client.client_id, REFRESH_TTL_S],
      );
      const found = rows[0];
      if (!found) throw new InvalidGrantError("Invalid or expired refresh token");
      if (!(await workspaceAllowed(found.workspaceId))) {
        throw new InvalidGrantError("This account is not allowed on this Kogno instance");
      }
      return issueTokens(client.client_id, found.workspaceId, found.scopes, resource?.href ?? found.resource, refreshToken);
    },

    async verifyAccessToken(token): Promise<AuthInfo> {
      const rows = await query<{ clientId: string; workspaceId: string; scopes: string; resource: string | null; exp: string; email: string | null; waitlist: string | null }>(
        `SELECT t."clientId", t."workspaceId", t.scopes, t.resource, EXTRACT(EPOCH FROM t."expiresAt")::bigint AS exp, u.email, wl.status AS waitlist
         FROM "McpOAuthToken" t
         JOIN "Workspace" w ON w.id = t."workspaceId"
         ${OWNER_ACCESS_JOIN}
         WHERE t."tokenHash" = $1 AND t.kind = 'access' AND t."revokedAt" IS NULL AND t."expiresAt" > NOW()
           AND w."deletionRequestedAt" IS NULL`,
        [sha256(token)],
      );
      const found = rows[0];
      if (!found) throw new InvalidTokenError("Invalid or expired access token");
      if (!isAccessAllowed(found.email, found.waitlist)) throw new InvalidTokenError("This account is not allowed on this Kogno instance");
      return {
        token,
        clientId: found.clientId,
        scopes: found.scopes ? found.scopes.split(" ") : [],
        expiresAt: Number(found.exp),
        ...(found.resource ? { resource: new URL(found.resource) } : {}),
        extra: { workspaceId: found.workspaceId },
      };
    },

    async revokeToken(client, request: OAuthTokenRevocationRequest) {
      await query(
        `UPDATE "McpOAuthToken" SET "revokedAt" = NOW()
         WHERE "tokenHash" = $1 AND "clientId" = $2 AND "revokedAt" IS NULL`,
        [sha256(request.token), client.client_id],
      );
    },
  };
}
