/**
 * Client for the app's internal API (AUD-22).
 *
 * The MCP server no longer writes domain data with its own SQL: every write
 * tool forwards its validated arguments to the Next.js app, which runs them
 * through the same service layer as the web UI (dates, source, journal,
 * person dedup, embeddings). Read tools still query Postgres directly.
 *
 * Env:
 *   INTERNAL_API_URL    the app's base URL; default http://app:3000 (the
 *                       compose network). For the local stdio server, the
 *                       instance's public URL (e.g. https://kogno.app).
 *   INTERNAL_API_TOKEN  shared secret, same value as the app's (≥ 32 chars).
 */

import { getWorkspaceId } from "./db.js";

const DEFAULT_URL = "http://app:3000";
const TIMEOUT_MS = 30_000;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: true };

function errorResult(error: string): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify({ success: false, error }, null, 2) }], isError: true };
}

/** Runs a write tool in the app and returns it as an MCP tool result. */
export async function callApp(tool: string, args: unknown): Promise<ToolResult> {
  const token = process.env.INTERNAL_API_TOKEN;
  if (!token) return errorResult("Kogno is misconfigured: INTERNAL_API_TOKEN is not set on the MCP server.");
  const base = (process.env.INTERNAL_API_URL || DEFAULT_URL).replace(/\/$/, "");

  let res: Response;
  try {
    res = await fetch(`${base}/api/internal/mcp/${encodeURIComponent(tool)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ workspaceId: getWorkspaceId(), args: args ?? {} }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(`callApp(${tool}) failed to reach the app:`, err);
    return errorResult("Kogno could not save this right now (the app is unreachable). Please try again in a moment.");
  }

  const body = (await res.json().catch(() => null)) as { result?: unknown; isError?: boolean; error?: string } | null;
  if (!res.ok || !body || !("result" in body)) {
    console.error(`callApp(${tool}) → HTTP ${res.status}:`, body?.error);
    return errorResult(`Kogno could not save this (${body?.error ?? `HTTP ${res.status}`}).`);
  }
  return {
    content: [{ type: "text", text: JSON.stringify(body.result, null, 2) }],
    ...(body.isError && { isError: true as const }),
  };
}
