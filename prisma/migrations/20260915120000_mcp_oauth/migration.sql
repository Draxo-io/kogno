-- OAuth state for the remote MCP endpoint (claude.ai custom connector).
CREATE TABLE IF NOT EXISTS "McpOAuthClient" (
    "clientId"  TEXT NOT NULL,
    "metadata"  JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "McpOAuthClient_pkey" PRIMARY KEY ("clientId")
);

CREATE TABLE IF NOT EXISTS "McpOAuthRequest" (
    "id"            TEXT NOT NULL,
    "clientId"      TEXT NOT NULL,
    "redirectUri"   TEXT NOT NULL,
    "codeChallenge" TEXT NOT NULL,
    "state"         TEXT,
    "scopes"        TEXT NOT NULL DEFAULT '',
    "resource"      TEXT,
    "workspaceId"   TEXT,
    "codeHash"      TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "usedAt"        TIMESTAMP(3),
    "expiresAt"     TIMESTAMP(3) NOT NULL,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "McpOAuthRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "McpOAuthRequest_codeHash_key" ON "McpOAuthRequest"("codeHash");

CREATE TABLE IF NOT EXISTS "McpOAuthToken" (
    "id"          TEXT NOT NULL,
    "tokenHash"   TEXT NOT NULL,
    "kind"        TEXT NOT NULL,
    "clientId"    TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "scopes"      TEXT NOT NULL DEFAULT '',
    "resource"    TEXT,
    "expiresAt"   TIMESTAMP(3) NOT NULL,
    "revokedAt"   TIMESTAMP(3),
    "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "McpOAuthToken_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "McpOAuthToken_tokenHash_key" ON "McpOAuthToken"("tokenHash");
CREATE INDEX IF NOT EXISTS "McpOAuthToken_workspaceId_idx" ON "McpOAuthToken"("workspaceId");

ALTER TABLE "McpOAuthToken" DROP CONSTRAINT IF EXISTS "McpOAuthToken_workspaceId_fkey";
ALTER TABLE "McpOAuthToken" ADD CONSTRAINT "McpOAuthToken_workspaceId_fkey"
    FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
