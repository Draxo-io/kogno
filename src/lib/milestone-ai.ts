/**
 * milestone-ai.ts — the optional AI half of "Save as milestone?" (TML-02).
 *
 * Only called when the heuristic already found a candidate, an
 * ANTHROPIC_API_KEY is configured, and the note is not restricted (UNI-06:
 * restricted text, health included, never goes to a cloud model). It only
 * rewrites the one line the user will see (or drops the suggestion when it
 * answers NONE); it never saves anything. Errors keep the heuristic's line.
 */

import Anthropic from "@anthropic-ai/sdk"
import { logApiUsage } from "./api-usage"

const MODEL = "claude-opus-5"

const SYSTEM = `You turn a note into one life milestone line, or say NONE.
A milestone is a lasting fact of someone's life: moving house, signing a lease, starting or leaving a job, a birth, a wedding, a separation.
Reply with exactly one line in English, in this shape: "<Started|Ended|Moved to|...> <what> — <Mon YYYY or D Mon YYYY>".
Use the date the note gives for the fact itself; if there is none, use the note date. Reply NONE when the note is not about such a fact.`

export function milestoneAiEnabled(): boolean {
  return !!process.env.ANTHROPIC_API_KEY
}

export async function refineMilestoneLine(input: { workspaceId: string; title: string; body: string; noteDate: string | null; heuristic: string }): Promise<{ line: string } | { none: true } | null> {
  if (!milestoneAiEnabled()) return null
  const started = Date.now()
  try {
    const client = new Anthropic()
    const params = {
      model: MODEL,
      max_tokens: 200,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low" },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: `Note date: ${input.noteDate ?? "unknown"}\nTitle: ${input.title}\n\n${input.body.slice(0, 4000)}\n\nA first guess was: ${input.heuristic}`,
      }],
    }
    const response = await client.beta.messages.create(params as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming)
    await logApiUsage({
      workspaceId: input.workspaceId,
      provider: "anthropic",
      model: response.model,
      feature: "milestone_suggestion",
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
      cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
      durationMs: Date.now() - started,
    })
    if (response.stop_reason === "refusal") return null
    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("\n")
    const line = text.split("\n").map((l) => l.trim().replace(/^["'“”]+|["'“”]+$/g, "")).find(Boolean)
    if (!line) return null
    if (/^none\b/i.test(line)) return { none: true }
    return { line: line.slice(0, 160) }
  } catch (err) {
    console.error("Milestone suggestion (AI) failed:", err instanceof Error ? err.message : err)
    return null
  }
}
