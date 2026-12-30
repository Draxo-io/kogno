import type { Instrumentation } from "next"

export function register() {}

/**
 * L14: server errors (route handlers, server components, server actions) go
 * to SENTRY_DSN (GlitchTip or Sentry) when it is set. Only the route and the
 * method are attached, never the request's headers or body.
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.SENTRY_DSN) return
  const { reportError } = await import("../mcp-server/src/error-report")
  await reportError(err, {
    service: "app",
    tags: { route: context.routePath, method: request.method, routeType: context.routeType },
    extra: { digest: (err as { digest?: string })?.digest },
  })
}
