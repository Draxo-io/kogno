#!/usr/bin/env node

/**
 * Kogno MCP Server — remote (Streamable HTTP) entrypoint.
 *
 * Serves the same tools as the local stdio server at <public URL>/mcp, so
 * claude.ai — and through it the Claude mobile apps and CarPlay voice — can
 * reach Kogno. Every request carries an OAuth access token and runs scoped to
 * the workspace that token was issued for.
 *
 * Env: DATABASE_URL, MCP_PUBLIC_URL (the instance's public URL, e.g. https://kogno.app), PORT.
 */

import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createServer } from "./server.js";
import { createOAuthProvider } from "./oauth.js";
import { runWithWorkspace, shutdown } from "./db.js";
import { reportError } from "./error-report.js";

const PUBLIC_URL = (process.env.MCP_PUBLIC_URL ?? "").replace(/\/$/, "");
// https, except on this machine (local MCP clients, docker compose up).
if (!/^https:\/\//.test(PUBLIC_URL) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(PUBLIC_URL)) {
  throw new Error("MCP_PUBLIC_URL must be an https URL (e.g. https://kogno.example.com), or http://localhost:<port>");
}
const PORT = Number(process.env.PORT ?? 3200);
const mcpUrl = new URL(`${PUBLIC_URL}/mcp`);

const provider = createOAuthProvider(`${PUBLIC_URL}/oauth/consent`);

const app = express();
// Behind nginx. Without this the SDK's rate limiter rejects X-Forwarded-For
// and every caller would share a single bucket.
app.set("trust proxy", 1);

// Metadata, dynamic registration, /authorize, /token, /revoke, and the
// protected-resource document that tells clients where all of that lives.
app.use(
  mcpAuthRouter({
    provider,
    issuerUrl: new URL(PUBLIC_URL),
    resourceServerUrl: mcpUrl,
    scopesSupported: ["kogno"],
    resourceName: "Kogno",
  }),
);

const bearer = requireBearerAuth({
  verifier: provider,
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
});

// Stateless: a fresh server and transport per request. Nothing to lose on a
// deploy, nothing shared between callers.
app.post("/mcp", bearer, express.json({ limit: "4mb" }), async (req, res) => {
  const auth = (req as express.Request & { auth?: AuthInfo }).auth;
  const workspaceId = auth?.extra?.workspaceId;
  if (typeof workspaceId !== "string") {
    res.status(403).json({ error: "token_without_workspace" });
    return;
  }

  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    // Plain JSON replies: nothing here streams, and it keeps proxies simple.
    enableJsonResponse: true,
  });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await runWithWorkspace(workspaceId, async () => {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });
  } catch (err) {
    console.error("MCP request failed:", err);
    void reportError(err, { service: "mcp", tags: { route: "/mcp" }, extra: { workspaceId } });
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null });
    }
  }
});

// Stateless mode has no server-initiated stream and no session to end.
const methodNotAllowed: express.RequestHandler = (_req, res) => {
  res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
};
app.get("/mcp", bearer, methodNotAllowed);
app.delete("/mcp", bearer, methodNotAllowed);

app.get("/healthz", (_req, res) => {
  res.json({ ok: true });
});

const httpServer = app.listen(PORT, "0.0.0.0", () => {
  console.log(`Kogno MCP (HTTP) listening on :${PORT} — public endpoint ${mcpUrl.href}`);
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
  void reportError(reason, { service: "mcp", tags: { kind: "unhandledRejection" } });
});

process.on("SIGTERM", () => {
  httpServer.close();
  void shutdown();
});
