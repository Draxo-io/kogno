import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"

/**
 * Token bucket per subject (a workspace, or an IP for anonymous forms) and per
 * action. It protects the endpoints that cost money or quota (OpenAI, Google
 * Drive) and the public forms from a runaway client.
 *
 * L14: the buckets live in Postgres (RateLimitBucket, one atomic upsert per
 * request), so every app instance shares them. RATE_LIMIT_STORE=memory keeps
 * them in this process instead (tests use memory). If the database call
 * fails the in-memory bucket decides: a limiter must not take the app down.
 */
export interface RateLimitRule {
  /** Requests allowed in a burst. */
  capacity: number
  /** Tokens added back per second. */
  refillPerSec: number
}

export const RATE_LIMITS = {
  // Typing in the search box: a burst of 30, then one per second.
  notesSearch: { capacity: 30, refillPerSec: 1 },
  // Google Drive scan: 3 in a row, then one every 2 minutes.
  meetingsSync: { capacity: 3, refillPerSec: 1 / 120 },
  // OpenAI backfill: 3 in a row, then one a minute.
  embedAll: { capacity: 3, refillPerSec: 1 / 60 },
  // PPL-01 "Find photos now" (40 outbound lookups each): 3 in a row, then one a minute.
  avatarsBatch: { capacity: 3, refillPerSec: 1 / 60 },
  // One person's "Find photo" / "Save photo to Google Contacts": 20, then one every 3 s.
  avatarLookup: { capacity: 20, refillPerSec: 1 / 3 },
  // VOZ-02 dictation (OpenAI, paid per minute of audio): 20 in a row, then 20 a minute.
  transcribe: { capacity: 20, refillPerSec: 20 / 60 },
  // L14, per IP: the landing page's waitlist form, 5 in a row, then 5 an hour.
  waitlistJoin: { capacity: 5, refillPerSec: 5 / 3600 },
  // L14, per IP: browser error reports, 20 in a row, then one every 10 s.
  clientErrors: { capacity: 20, refillPerSec: 1 / 10 },
} satisfies Record<string, RateLimitRule>

interface Bucket {
  tokens: number
  updatedAt: number
}

const MAX_BUCKETS = 10_000
const buckets = new Map<string, Bucket>()

export interface RateLimitResult {
  ok: boolean
  /** Seconds until the next request would be allowed (0 when ok). */
  retryAfterSec: number
}

export function takeToken(key: string, rule: RateLimitRule, now = Date.now()): RateLimitResult {
  let bucket = buckets.get(key)
  if (!bucket) {
    if (buckets.size >= MAX_BUCKETS) {
      // Oldest entry first (Map keeps insertion order): bounded memory.
      const oldest = buckets.keys().next().value
      if (oldest !== undefined) buckets.delete(oldest)
    }
    bucket = { tokens: rule.capacity, updatedAt: now }
    buckets.set(key, bucket)
  } else {
    const elapsedSec = Math.max(0, now - bucket.updatedAt) / 1000
    bucket.tokens = Math.min(rule.capacity, bucket.tokens + elapsedSec * rule.refillPerSec)
    bucket.updatedAt = now
  }
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1
    return { ok: true, retryAfterSec: 0 }
  }
  return { ok: false, retryAfterSec: Math.max(1, Math.ceil((1 - bucket.tokens) / rule.refillPerSec)) }
}

export function rateLimitStore(env: Record<string, string | undefined> = process.env): "postgres" | "memory" {
  if (env.RATE_LIMIT_STORE === "memory" || env.RATE_LIMIT_STORE === "postgres") return env.RATE_LIMIT_STORE
  return env.NODE_ENV === "test" ? "memory" : "postgres"
}

/** One atomic refill-and-take in Postgres; the clock is the database's. */
export async function takeSharedToken(key: string, rule: RateLimitRule): Promise<RateLimitResult> {
  const rows = await prisma.$queryRaw<{ tokens: number; allowed: boolean }[]>`
    INSERT INTO "RateLimitBucket" ("key", "tokens", "allowed", "updatedAt")
    VALUES (${key}, ${rule.capacity - 1}, true, LOCALTIMESTAMP)
    ON CONFLICT ("key") DO UPDATE SET
      "allowed" = LEAST(${rule.capacity}::float8, "RateLimitBucket"."tokens" + GREATEST(0, EXTRACT(EPOCH FROM (LOCALTIMESTAMP - "RateLimitBucket"."updatedAt"))) * ${rule.refillPerSec}::float8) >= 1,
      "tokens" = LEAST(${rule.capacity}::float8, "RateLimitBucket"."tokens" + GREATEST(0, EXTRACT(EPOCH FROM (LOCALTIMESTAMP - "RateLimitBucket"."updatedAt"))) * ${rule.refillPerSec}::float8)
        - CASE WHEN LEAST(${rule.capacity}::float8, "RateLimitBucket"."tokens" + GREATEST(0, EXTRACT(EPOCH FROM (LOCALTIMESTAMP - "RateLimitBucket"."updatedAt"))) * ${rule.refillPerSec}::float8) >= 1 THEN 1 ELSE 0 END,
      "updatedAt" = LOCALTIMESTAMP
    RETURNING "tokens", "allowed"`
  // Now and then, drop buckets idle for a day (they would be full anyway).
  if (Math.random() < 0.005) {
    void prisma.$executeRaw`DELETE FROM "RateLimitBucket" WHERE "updatedAt" < LOCALTIMESTAMP - INTERVAL '1 day'`.catch(() => undefined)
  }
  const row = rows[0]
  if (!row || row.allowed) return { ok: true, retryAfterSec: 0 }
  return { ok: false, retryAfterSec: Math.max(1, Math.ceil((1 - Number(row.tokens)) / rule.refillPerSec)) }
}

/** Takes a token for `subject` (a workspace id, or `ip:<address>`). */
export async function checkRateLimit(subject: string, action: keyof typeof RATE_LIMITS, now = Date.now()): Promise<RateLimitResult> {
  const key = `${action}:${subject}`
  const rule = RATE_LIMITS[action]
  if (rateLimitStore() === "memory") return takeToken(key, rule, now)
  try {
    return await takeSharedToken(key, rule)
  } catch (err) {
    console.error("rate limit: database bucket failed, using the in-memory one:", err)
    return takeToken(key, rule, now)
  }
}

/**
 * null when the request may go ahead, otherwise the 429 response to return:
 *
 *   const limited = await rateLimit(workspaceId, "notesSearch")
 *   if (limited) return limited
 */
export async function rateLimit(subject: string, action: keyof typeof RATE_LIMITS, now = Date.now()): Promise<NextResponse | null> {
  const r = await checkRateLimit(subject, action, now)
  if (r.ok) return null
  return NextResponse.json(
    { error: `Too many requests. Try again in ${r.retryAfterSec} second${r.retryAfterSec === 1 ? "" : "s"}.`, retryAfter: r.retryAfterSec },
    { status: 429, headers: { "Retry-After": String(r.retryAfterSec) } },
  )
}

/** Tests only. */
export function resetRateLimits() {
  buckets.clear()
}
