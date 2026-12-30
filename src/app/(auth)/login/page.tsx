import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { isAPIError } from "better-auth/api"
import { auth, EMAIL_NOT_ALLOWED, isEmailLoginEnabled, isGoogleLoginEnabled } from "@/lib/auth"
import { safeReturnPath } from "@/lib/auth-policy"
import { getOptionalSession } from "@/lib/session"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

function errorMessage(error: string): string {
  if (error === EMAIL_NOT_ALLOWED) return "This account isn't allowed to sign in to this Kogno instance."
  if (error === "INVALID_TOKEN") return "This sign-in link has expired or was already used. Ask for a new one."
  return "Sign-in didn't complete. Please try again."
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string; error?: string; sent?: string }>
}) {
  const { callbackUrl, error, sent } = await searchParams
  // Only same-origin paths: an absolute or protocol-relative URL here would
  // turn the login page into an open redirect.
  const target = safeReturnPath(callbackUrl)
  const isConsent = target.startsWith("/oauth/consent")
  // A valid session goes straight on. The proxy only checks that a cookie
  // exists, so a stale one lands here and still gets the sign-in button.
  if (await getOptionalSession()) redirect(target)
  const google = isGoogleLoginEnabled()
  const email = isEmailLoginEnabled()
  const loginPath = `/login?callbackUrl=${encodeURIComponent(target)}`

  async function signInWithGoogle() {
    "use server"
    const { url } = await auth.api.signInSocial({
      headers: await headers(),
      body: {
        provider: "google",
        callbackURL: target,
        errorCallbackURL: loginPath,
        disableRedirect: true,
      },
    })
    if (!url) redirect(target)
    redirect(url)
  }

  async function signInWithEmail(formData: FormData) {
    "use server"
    const address = String(formData.get("email") ?? "").trim()
    try {
      await auth.api.signInMagicLink({
        headers: await headers(),
        body: { email: address, callbackURL: target, errorCallbackURL: loginPath },
      })
    } catch (e) {
      const code = isAPIError(e) && e.body?.code === EMAIL_NOT_ALLOWED ? EMAIL_NOT_ALLOWED : "EMAIL_FAILED"
      redirect(`${loginPath}&error=${code}`)
    }
    // The address stays out of the URL.
    redirect(`${loginPath}&sent=1`)
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      {/* Wordmark */}
      <div className="mb-10 text-center">
        <h1 className="text-[22px] font-semibold tracking-tight text-foreground select-none">
          Kogno
        </h1>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          Your second brain, for you and Claude
        </p>
      </div>

      {/* Sign-in card */}
      <div className="w-full max-w-[340px] rounded-xl border border-border bg-card p-8 shadow-sm">
        <p className="mb-6 text-[13px] text-muted-foreground text-center leading-relaxed">
          {isConsent ? (
            <>Sign in to let Claude<br />access your Kogno.</>
          ) : (
            <>Sign in to access your tasks,<br />notes, and projects.</>
          )}
        </p>
        {error && (
          <p role="alert" className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-center text-[12px] leading-relaxed text-destructive">
            {errorMessage(error)}
          </p>
        )}
        {sent && (
          <p role="status" className="mb-4 rounded-md bg-primary/10 px-3 py-2 text-center text-[12px] leading-relaxed text-foreground">
            Check your inbox: we sent you a sign-in link.
          </p>
        )}
        {google && (
          <form action={signInWithGoogle}>
            <Button
              variant="outline"
              className="w-full h-10 gap-2.5 text-[13px] font-medium border-border hover:bg-accent hover:text-accent-foreground transition-colors duration-150"
              type="submit"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24">
                <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4" />
                <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
                <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
              </svg>
              Continue with Google
            </Button>
          </form>
        )}
        {google && email && (
          <div className="my-5 flex items-center gap-3 text-[11px] text-muted-foreground">
            <span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" />
          </div>
        )}
        {email && (
          <form action={signInWithEmail} className="flex flex-col gap-2.5">
            <label htmlFor="login-email" className="sr-only">Email</label>
            <Input
              id="login-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@example.com"
              className="h-10 text-[13px]"
            />
            <Button type="submit" className="w-full h-10 text-[13px] font-medium">
              Email me a sign-in link
            </Button>
          </form>
        )}
        {!google && !email && (
          <p className="text-center text-[12px] leading-relaxed text-muted-foreground">
            No sign-in method is configured. Set SMTP_URL (email links) or GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
          </p>
        )}
      </div>
    </div>
  )
}
