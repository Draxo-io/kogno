import { prisma } from "./prisma"

// Pricing per million tokens (USD) — updated April 2025
const PRICING: Record<string, { input: number; output: number; cacheRead?: number; cacheWrite?: number }> = {
  "claude-sonnet-4-20250514": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  "claude-haiku-4-5-20251001": { input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }, // server-side fallback
  "whisper-1": { input: 0, output: 0 }, // Whisper charges per minute, not tokens
  // VOZ-02 dictation: audio input / text output tokens (estimate).
  "gpt-4o-transcribe": { input: 6, output: 10 },
  "gpt-4o-mini-transcribe": { input: 3, output: 5 },
}

function estimateCost(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens: number,
  cacheWriteTokens: number
): number {
  const pricing = PRICING[model]
  if (!pricing) return 0

  return (
    (inputTokens * pricing.input) / 1_000_000 +
    (outputTokens * pricing.output) / 1_000_000 +
    (cacheReadTokens * (pricing.cacheRead ?? 0)) / 1_000_000 +
    (cacheWriteTokens * (pricing.cacheWrite ?? 0)) / 1_000_000
  )
}

interface LogUsageParams {
  workspaceId: string
  provider: "anthropic" | "openai"
  model: string
  feature: "meeting_title" | "agenda_recap" | "milestone_suggestion" | "transcribe"
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  durationMs?: number
  metadata?: Record<string, unknown>
}

export async function logApiUsage(params: LogUsageParams): Promise<void> {
  const cacheRead = params.cacheReadTokens ?? 0
  const cacheWrite = params.cacheWriteTokens ?? 0

  try {
    await prisma.apiUsageLog.create({
      data: {
        workspaceId: params.workspaceId,
        provider: params.provider,
        model: params.model,
        feature: params.feature,
        inputTokens: params.inputTokens,
        outputTokens: params.outputTokens,
        cacheReadTokens: cacheRead,
        cacheWriteTokens: cacheWrite,
        totalCost: estimateCost(params.model, params.inputTokens, params.outputTokens, cacheRead, cacheWrite),
        durationMs: params.durationMs,
        metadata: params.metadata ? JSON.parse(JSON.stringify(params.metadata)) : undefined,
      },
    })
  } catch (err) {
    console.error("[api-usage] Failed to log:", err)
  }
}
