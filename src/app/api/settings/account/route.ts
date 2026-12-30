import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { readJson, withServiceErrors } from "@/server/http"
import { updateAccountSettings } from "@/server/services/settings"

/** PATCH { birthDate?: "YYYY-MM-DD" | null, timeZone?, dictationLanguage?: "pt" | "en" | "auto" } — Settings → Account (SET-01). */
export async function PATCH(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  return withServiceErrors(async () => {
    const b = await readJson(req)
    return NextResponse.json(await updateAccountSettings(workspaceId, { birthDate: b.birthDate, timeZone: b.timeZone, dictationLanguage: b.dictationLanguage }))
  })
}
