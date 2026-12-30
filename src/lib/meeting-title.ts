/**
 * meeting-title.ts
 * Names the notes the Meet import creates for meetings that had no calendar
 * event — Meet only calls those "Reunião iniciada às …". The user reviews the
 * name in "To Review" before saving, so a miss here is cheap.
 */

import Anthropic from "@anthropic-ai/sdk"
import { logApiUsage } from "./api-usage"

const MODEL = "claude-opus-5"
const client = new Anthropic()

const SYSTEM = `You name meeting minutes.
You receive the summary and details Google Meet generated for a meeting and return a short title in English, at most 60 characters, that says what it was about. If it helps tell the meeting apart, include who it was with. Do not include the date. Reply with the title only, without quotes or final punctuation.`

export async function suggestMeetingTitle(input: {
  workspaceId: string
  summary: string | null
  details: string | null
  /** Other participants — the user themselves already left out. */
  speakers: string[]
  /** Whose archive this is: never part of the title. */
  ownerName: string | null
}): Promise<string | null> {
  if (!input.summary && !input.details) return null
  const context = [
    input.summary && `Summary:\n${input.summary}`,
    input.details && `Details:\n${input.details}`,
    input.speakers.length > 0 && `Attendees: ${input.speakers.join(", ")}`,
    input.ownerName && `The title is for ${input.ownerName}'s personal archive: do not include their name.`,
  ]
    .filter(Boolean)
    .join("\n\n")

  const started = Date.now()
  try {
    const params = {
      model: MODEL,
      max_tokens: 2000,
      // Opt in to Anthropic's recommended fallback model if this one declines.
      // The installed SDK (0.80) doesn't type `fallbacks` yet, hence the cast.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{ role: "user", content: context }],
    }
    const response = await client.beta.messages.create(
      params as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
    )

    await logApiUsage({
      workspaceId: input.workspaceId,
      provider: "anthropic",
      model: response.model,
      feature: "meeting_title",
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      durationMs: Date.now() - started,
    })

    if (response.stop_reason === "refusal") return null
    const text = response.content
      .map((block) => (block.type === "text" ? block.text : ""))
      .join("\n")
    const firstLine = text.split("\n").map((l) => l.trim()).find(Boolean)
    const title = firstLine?.replace(/^["'«“”]+|["'»“”.]+$/g, "").trim()
    return title ? title.slice(0, 80) : null
  } catch (err) {
    if (err instanceof Anthropic.APIError) {
      console.error(`Meeting title failed (${err.status}):`, err.message)
    } else {
      console.error("Meeting title failed:", err)
    }
    return null
  }
}
