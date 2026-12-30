import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { getSessionCookie } from "better-auth/cookies"
import {
  authSecret,
  isLegacySessionToken,
  LEGACY_SESSION_COOKIES,
  sessionCookieName,
  signSessionToken,
} from "@/lib/legacy-session"
import { SESSION_EXPIRES_IN_SEC } from "@/lib/auth-schema"
import { isPublicSitePath, publicSiteEnabled } from "@/lib/features"

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  const isLoginPage = pathname === "/login"

  // An Auth.js-era sign-in: its "Session" row is a valid Better Auth session,
  // so re-issue the cookie in Better Auth's format instead of signing the user
  // out. The rewritten request cookie lets this very request through too.
  if (!getSessionCookie(request)) {
    const legacy = LEGACY_SESSION_COOKIES.map((name) => request.cookies.get(name)?.value).find(isLegacySessionToken)
    const secret = authSecret()
    if (legacy && secret) {
      const name = sessionCookieName()
      const value = await signSessionToken(legacy, secret)
      request.cookies.set(name, value)
      const res = NextResponse.next({ request: { headers: request.headers } })
      res.cookies.set(name, value, {
        httpOnly: true,
        sameSite: "lax",
        secure: name.startsWith("__Secure-"),
        path: "/",
        maxAge: SESSION_EXPIRES_IN_SEC,
      })
      for (const old of LEGACY_SESSION_COOKIES) if (request.cookies.has(old)) res.cookies.delete(old)
      return res
    }
  }

  // Only the cookie's presence is checked here; pages validate the session
  // (getSession) and the login page forwards a valid one to /today itself, so
  // a stale cookie can't cause a redirect loop.
  // The public site (cloud only) is open to visitors without a session.
  const isPublicPage = publicSiteEnabled() && isPublicSitePath(pathname)
  if (!getSessionCookie(request) && !isLoginPage && !isPublicPage) {
    const login = new URL("/login", request.url)
    // Remember where the user was heading so signing in returns them there.
    // The OAuth consent page depends on this: claude.ai opens it in a browser
    // that may not be signed in to Kogno yet.
    if (pathname !== "/") login.searchParams.set("callbackUrl", pathname + search)
    return NextResponse.redirect(login)
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    // api/cron is excluded here and guarded by CRON_SECRET in each route —
    // without this the scheduler's requests get redirected to /login and every
    // cron silently no-ops. api/internal is the MCP → app channel, guarded by
    // INTERNAL_API_TOKEN in src/server/internal-auth.ts. api/health is for
    // uptime monitors and answers only ok / not ok (L14).
    "/((?!api/auth|api/context|api/connect|api/cron|api/health|api/internal|_next/static|_next/image|favicon.ico|manifest.json|robots.txt|sitemap.xml|sw.js|icons/|screenshots/).*)",
  ],
}
