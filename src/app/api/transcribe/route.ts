import { NextRequest, NextResponse } from "next/server"
import { getWorkspaceId } from "@/lib/session"
import { rateLimit } from "@/server/rate-limit"
import { isAudioMimeType, MAX_AUDIO_BYTES } from "@/lib/dictation"
import { NOT_CONFIGURED, transcribeAudio, TranscribeError } from "@/server/services/transcribe"

export const runtime = "nodejs"

/** Multipart overhead allowed on top of the audio itself. */
const FORM_OVERHEAD = 64 * 1024

/**
 * POST /api/transcribe (VOZ-02) — multipart `audio` (≤ 25 MB, WebM or MP4 as
 * browsers record them) and an optional `durationSec` → `{ text }`, through
 * OpenAI gpt-4o-transcribe in the language set in Settings → Account. The
 * audio is never stored. 503 when OPENAI_API_KEY is missing; 429 past 20
 * requests in a burst per workspace.
 */
export async function POST(req: NextRequest) {
  const workspaceId = await getWorkspaceId()
  if (!process.env.OPENAI_API_KEY) return NextResponse.json({ error: NOT_CONFIGURED }, { status: 503 })

  const limited = await rateLimit(workspaceId, "transcribe")
  if (limited) return limited

  const length = Number(req.headers.get("content-length") ?? 0)
  if (length > MAX_AUDIO_BYTES + FORM_OVERHEAD) {
    return NextResponse.json({ error: "That recording is too long to transcribe (max 25 MB)." }, { status: 413 })
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: "Send the recording as multipart form data (field \"audio\")." }, { status: 400 })
  }
  const audio = form.get("audio")
  if (!audio || typeof audio === "string") return NextResponse.json({ error: "No audio received." }, { status: 400 })
  if (!isAudioMimeType(audio.type)) return NextResponse.json({ error: "That file isn't audio." }, { status: 400 })
  const rawDuration = Number(form.get("durationSec"))
  const durationSec = Number.isFinite(rawDuration) && rawDuration >= 0 ? Math.round(rawDuration) : null

  try {
    const { text, language } = await transcribeAudio(workspaceId, audio, { durationSec })
    return NextResponse.json({ text, language })
  } catch (err) {
    if (err instanceof TranscribeError) return NextResponse.json({ error: err.message }, { status: err.status })
    console.error("POST /api/transcribe failed:", err)
    return NextResponse.json({ error: "Couldn't transcribe. Try again." }, { status: 500 })
  }
}
