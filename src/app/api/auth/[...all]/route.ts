import { toNextJsHandler } from "better-auth/next-js"
import { auth } from "@/lib/auth"

// Better Auth's endpoints, including /api/auth/callback/google — the same
// redirect URI Auth.js used, so the Google OAuth client needs no change.
export const { GET, POST } = toNextJsHandler(auth)
