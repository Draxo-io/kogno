import { createHash, timingSafeEqual } from "crypto"

/**
 * Service-to-service auth for /api/internal/* (the MCP container calling the
 * app over the private compose network).
 *
 * The caller sends `Authorization: Bearer <INTERNAL_API_TOKEN>`. Fails closed:
 * with no token configured (or one shorter than 32 characters) every request
 * is refused. Compared in constant time over SHA-256 digests, so neither the
 * content nor the length of the secret leaks through timing.
 */
export const MIN_INTERNAL_TOKEN_LENGTH = 32

export function checkInternalToken(
  authorization: string | null | undefined,
  expected: string | undefined = process.env.INTERNAL_API_TOKEN,
): boolean {
  if (!expected || expected.length < MIN_INTERNAL_TOKEN_LENGTH) return false
  const m = /^Bearer\s+(.+)$/i.exec(authorization ?? "")
  if (!m) return false
  const a = createHash("sha256").update(m[1].trim()).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}
