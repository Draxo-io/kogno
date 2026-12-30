#!/usr/bin/env node

/**
 * Kogno MCP Server — local (stdio) entrypoint.
 *
 * Usage:
 *   DATABASE_URL=... WORKSPACE_ID=... node dist/index.js
 *
 * The remote server used by claude.ai and the Claude mobile apps lives in
 * http.ts; both share the tools defined in server.ts.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";
import { shutdown } from "./db.js";

async function main() {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on("SIGINT", async () => {
    await shutdown();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
