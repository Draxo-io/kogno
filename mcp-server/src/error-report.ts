/**
 * L14 — error reporting to any Sentry-compatible endpoint (GlitchTip
 * self-hosted, or Sentry) when SENTRY_DSN is set; a no-op otherwise. A few
 * lines over the store's envelope API instead of the Sentry SDK: no
 * dependency, no build plugin, and the same code for the app and the MCP
 * server. No imports, so the app can load it (like ./access).
 *
 * Only the error, where it happened and the release go out. Never request
 * bodies, headers, cookies or note content: `extra` is for ids and routes.
 */

export interface ParsedDsn {
  envelopeUrl: string;
  publicKey: string;
  dsn: string;
}

/** https://<key>@<host>[/<path>]/<projectId> → the envelope endpoint, or null. */
export function parseDsn(raw: string | undefined): ParsedDsn | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    const parts = u.pathname.split("/").filter(Boolean);
    const projectId = parts.pop();
    if (!u.username || !projectId || !/^https?:$/.test(u.protocol)) return null;
    const base = `${u.protocol}//${u.host}${parts.length ? `/${parts.join("/")}` : ""}`;
    return { envelopeUrl: `${base}/api/${projectId}/envelope/`, publicKey: u.username, dsn: raw.trim() };
  } catch {
    return null;
  }
}

interface Frame { filename?: string; function?: string; lineno?: number; colno?: number }

/** "    at fn (file:line:col)" lines → Sentry frames, innermost last. */
export function stackFrames(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(1, 51)) {
    const m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
    if (m) frames.push({ function: m[1] ?? "?", filename: m[2], lineno: Number(m[3]), colno: Number(m[4]) });
  }
  return frames.reverse();
}

export interface ReportContext {
  /** "app" | "mcp" | "browser" */
  service: string;
  /** Short, low-cardinality labels: route, method, tool name. */
  tags?: Record<string, string>;
  /** Ids only, never content. */
  extra?: Record<string, unknown>;
  level?: "error" | "warning" | "fatal";
}

const randomHex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");

export function buildEnvelope(err: unknown, ctx: ReportContext, dsn: ParsedDsn, env: Record<string, string | undefined> = process.env, now = new Date()): { eventId: string; body: string } {
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : JSON.stringify(err));
  const eventId = randomHex(32);
  const event = {
    event_id: eventId,
    timestamp: now.getTime() / 1000,
    platform: "node",
    level: ctx.level ?? "error",
    server_name: ctx.service,
    release: env.SENTRY_RELEASE || env.NEXT_PUBLIC_BUILD_ID || undefined,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || "production",
    tags: { service: ctx.service, ...ctx.tags },
    extra: ctx.extra,
    exception: { values: [{ type: e.name || "Error", value: e.message.slice(0, 2000), stacktrace: { frames: stackFrames(e.stack) } }] },
  };
  const body = [
    JSON.stringify({ event_id: eventId, sent_at: now.toISOString(), dsn: dsn.dsn }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
  return { eventId, body };
}

/** Sends the error; never throws and never waits more than 3 s. Returns the event id, or null when off. */
export async function reportError(err: unknown, ctx: ReportContext, env: Record<string, string | undefined> = process.env): Promise<string | null> {
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) return null;
  const { eventId, body } = buildEnvelope(err, ctx, dsn, env);
  try {
    await fetch(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=kogno/1.0`,
      },
      body,
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Reporting must never break the request that failed.
  }
  return eventId;
}
