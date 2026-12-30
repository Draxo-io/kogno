/**
 * OpenAI text-embedding-3-small wrapper.
 * Returns a 1536-dim vector for the given text.
 * Fire-and-forget pattern: never throws, returns null on failure.
 */
export async function generateEmbedding(text: string): Promise<number[] | null> {
  const key = process.env.OPENAI_API_KEY
  if (!key) return null

  // Truncate to ~8000 chars (well within the 8191 token limit)
  const input = text.slice(0, EMBEDDING_MAX_CHARS).trim()
  if (!input) return null

  try {
    const res = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: "text-embedding-3-small", input }),
    })
    if (!res.ok) return null
    const data = await res.json() as { data: { embedding: number[] }[] }
    return data.data[0]?.embedding ?? null
  } catch {
    return null
  }
}

/** Characters per batched request: well under OpenAI's 300k tokens per request. */
const BATCH_MAX_CHARS = 400_000

/**
 * Several texts in as few requests as possible (one for a normal embedding
 * job batch; split only past BATCH_MAX_CHARS). Returns one vector per text,
 * in order (null for an empty text or a failed chunk), or null when every
 * request failed. Never throws.
 */
export async function generateEmbeddings(texts: string[]): Promise<(number[] | null)[] | null> {
  const key = process.env.OPENAI_API_KEY
  if (!key) return null
  const out: (number[] | null)[] = texts.map(() => null)
  const sent = texts.map((t, i) => ({ input: t.slice(0, EMBEDDING_MAX_CHARS).trim(), i })).filter((x) => x.input)
  if (!sent.length) return out

  const chunks: (typeof sent)[] = []
  let size = 0
  for (const x of sent) {
    if (!chunks.length || size + x.input.length > BATCH_MAX_CHARS) { chunks.push([]); size = 0 }
    chunks[chunks.length - 1].push(x)
    size += x.input.length
  }

  let ok = 0
  for (const chunk of chunks) {
    try {
      const res = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { "Authorization": `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: "text-embedding-3-small", input: chunk.map((x) => x.input) }),
      })
      if (!res.ok) {
        console.warn(`[embeddings] batch of ${chunk.length} failed: HTTP ${res.status}`)
        continue
      }
      const data = await res.json() as { data: { index: number; embedding: number[] }[] }
      for (const row of data.data ?? []) {
        const target = chunk[row.index]
        if (target) out[target.i] = row.embedding ?? null
      }
      ok++
    } catch (err) {
      console.warn("[embeddings] batch request failed:", err instanceof Error ? err.message : err)
    }
  }
  return ok ? out : null
}

/** Formats a float array as a Postgres vector literal: '[0.1,0.2,...]' */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(",")}]`
}

/** Max characters sent to the embeddings API (well within the 8191-token limit). */
export const EMBEDDING_MAX_CHARS = 8000

/** Builds the text to embed for a note: title + body + Gemini meeting summary, trimmed to 8000 chars. */
export function noteEmbeddingText(title: string, bodyMd?: string | null, meetingSummary?: string | null): string {
  return [title, bodyMd, meetingSummary]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, EMBEDDING_MAX_CHARS)
}
