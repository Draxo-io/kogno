import pg from "pg";
import { AsyncLocalStorage } from "node:async_hooks";

let pool: pg.Pool | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      // TLS only when the URL asks for it (managed providers); the VPS Postgres sits on
      // the private compose network and does not speak TLS.
      ssl: /sslmode=(require|verify-ca|verify-full)/.test(process.env.DATABASE_URL ?? "")
        ? { rejectUnauthorized: false }
        : false,
      max: 3,
    });
  }
  return pool;
}

// The remote (HTTP) server runs each request inside the workspace its OAuth
// token was issued for. The local stdio server has no token and keeps using
// WORKSPACE_ID from the environment. With neither, fail rather than guess.
const workspaceContext = new AsyncLocalStorage<{ workspaceId: string }>();

export function runWithWorkspace<T>(workspaceId: string, fn: () => T): T {
  return workspaceContext.run({ workspaceId }, fn);
}

export function getWorkspaceId(): string {
  const scoped = workspaceContext.getStore()?.workspaceId;
  if (scoped) return scoped;
  const id = process.env.WORKSPACE_ID;
  if (!id) throw new Error("WORKSPACE_ID env var is required");
  return id;
}

/** Run a parameterized query scoped to the workspace */
export async function query<T extends pg.QueryResultRow = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const result = await getPool().query<T>(sql, params);
  return result.rows;
}

/** Fire-and-forget audit log entry for MCP tool calls */
export function logAudit(opts: {
  tool: string;
  action: "read" | "write" | "archive";
  params?: Record<string, unknown>;
  resultSummary?: string;
  entityType?: string;
  entityId?: string;
}): void {
  const ws = getWorkspaceId();
  const id = `al${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  getPool()
    .query(
      `INSERT INTO "AuditLog" (id, "workspaceId", tool, action, params, "resultSummary", "entityType", "entityId", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())`,
      [
        id,
        ws,
        opts.tool,
        opts.action,
        opts.params ? JSON.stringify(opts.params) : null,
        opts.resultSummary ?? null,
        opts.entityType ?? null,
        opts.entityId ?? null,
      ]
    )
    .catch(() => {}); // never block on audit failures
}

export async function shutdown() {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
