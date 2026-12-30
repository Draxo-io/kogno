import { redirect } from "next/navigation"

/** SET-01: Claude Code's context hook lives in Settings → Integrations. */
export default function ConnectClaudePage() {
  redirect("/settings#integrations")
}
