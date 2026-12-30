/**
 * Dictation (VOZ-02): one recording → text, with OpenAI's audio
 * transcriptions (model "gpt-4o-transcribe", overridable with
 * OPENAI_TRANSCRIBE_MODEL). Only the audio and the language hint are sent —
 * no note, project or person context, so dictating inside a restricted note
 * sends nothing else. The audio is never stored: it lives in memory for the
 * request only. Usage is logged (feature "transcribe") without the text.
 */

import { prisma } from "@/lib/prisma"
import { logApiUsage } from "@/lib/api-usage"
import { audioFileName, isDictationLanguage, MAX_AUDIO_BYTES, type DictationLanguage } from "@/lib/dictation"

export const TRANSCRIPTIONS_URL = "https://api.openai.com/v1/audio/transcriptions"
export const DEFAULT_TRANSCRIBE_MODEL = "gpt-4o-transcribe"
const TIMEOUT_MS = 120_000

/** A failure the route returns as-is: status and a message for the user. */
export class TranscribeError extends Error {
  constructor(public readonly status: 400 | 413 | 429 | 502 | 503 | 504, message: string) {
    super(message)
    this.name = "TranscribeError"
  }
}

export const NOT_CONFIGURED = "Dictation isn't set up (OPENAI_API_KEY)"

export function transcribeModel(): string {
  return process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL
}

export async function dictationLanguageOf(workspaceId: string): Promise<DictationLanguage> {
  const ws = await prisma.workspace.findUnique({ where: { id: workspaceId }, select: { dictationLanguage: true } })
  return isDictationLanguage(ws?.dictationLanguage) ? ws.dictationLanguage : "auto"
}

interface OpenAIUsage {
  input_tokens?: number
  output_tokens?: number
  seconds?: number
}

export async function transcribeAudio(
  workspaceId: string,
  audio: Blob,
  opts: { durationSec?: number | null } = {},
): Promise<{ text: string; language: DictationLanguage; model: string }> {
  const key = process.env.OPENAI_API_KEY
  if (!key) throw new TranscribeError(503, NOT_CONFIGURED)
  if (audio.size === 0) throw new TranscribeError(400, "No audio received.")
  if (audio.size > MAX_AUDIO_BYTES) throw new TranscribeError(413, "That recording is too long to transcribe (max 25 MB).")

  const language = await dictationLanguageOf(workspaceId)
  const model = transcribeModel()
  const form = new FormData()
  form.append("file", audio, audioFileName(audio.type))
  form.append("model", model)
  form.append("response_format", "json")
  if (language !== "auto") form.append("language", language)

  const started = Date.now()
  let res: Response
  try {
    res = await fetch(TRANSCRIPTIONS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    const timedOut = (err as { name?: string })?.name === "TimeoutError"
    throw new TranscribeError(timedOut ? 504 : 502, timedOut ? "Transcription took too long. Try a shorter recording." : "Couldn't reach the transcription service. Try again.")
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "")
    console.error(`[transcribe] OpenAI ${res.status}: ${detail.slice(0, 300)}`)
    if (res.status === 401 || res.status === 403) throw new TranscribeError(503, "Dictation isn't set up correctly (the OpenAI key was refused).")
    if (res.status === 429) throw new TranscribeError(429, "The transcription service is busy. Try again in a moment.")
    if (res.status === 400 || res.status === 413 || res.status === 415) throw new TranscribeError(400, "Couldn't read that recording. Try again.")
    throw new TranscribeError(502, "The transcription service failed. Try again.")
  }
  const data = (await res.json().catch(() => ({}))) as { text?: unknown; usage?: OpenAIUsage }
  const text = typeof data.text === "string" ? data.text.trim() : ""

  await logApiUsage({
    workspaceId,
    provider: "openai",
    model,
    feature: "transcribe",
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
    durationMs: Date.now() - started,
    // Never the text: only what the cost depends on.
    metadata: {
      bytes: audio.size,
      mimeType: audio.type || null,
      language,
      ...(opts.durationSec != null && { durationSec: opts.durationSec }),
      ...(data.usage?.seconds != null && { billedSeconds: data.usage.seconds }),
    },
  })
  return { text, language, model }
}
