/**
 * L14: the caller's IP for per-IP limits on anonymous endpoints. Behind the
 * reverse proxy the first X-Forwarded-For hop is the client (nginx and the
 * Cloudflare tunnel set it); X-Real-IP next; "unknown" puts every caller
 * without a header in one shared bucket, which fails safe.
 */
export function clientIp(headers: Pick<Headers, "get">): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim()
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown"
}
