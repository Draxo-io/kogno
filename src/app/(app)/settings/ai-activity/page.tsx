import { redirect } from "next/navigation"

/** SET-01: the agents' activity is the "AI & MCP" section of Settings. */
export default function AIActivityPage() {
  redirect("/settings#ai")
}
