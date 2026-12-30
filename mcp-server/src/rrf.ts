/**
 * Reciprocal Rank Fusion — copy of src/lib/rrf.ts in the app (this package
 * builds on its own). Each list adds 1 / (k + rank) to an id, rank 1-based;
 * ties keep first-appearance order. Keep both copies identical.
 */

export const RRF_K = 60

export interface RrfHit {
  id: string
  score: number
  /** 1-based rank of the id in each input list (null when absent). */
  ranks: (number | null)[]
}

export function rrfMerge(lists: readonly (readonly string[])[], k = RRF_K): RrfHit[] {
  const hits = new Map<string, RrfHit & { first: number }>()
  let seen = 0
  lists.forEach((list, li) => {
    const done = new Set<string>()
    list.forEach((id, i) => {
      if (done.has(id)) return // a duplicate within one list counts once, at its best rank
      done.add(id)
      let hit = hits.get(id)
      if (!hit) {
        hit = { id, score: 0, ranks: lists.map(() => null), first: seen++ }
        hits.set(id, hit)
      }
      hit.ranks[li] = i + 1
      hit.score += 1 / (k + i + 1)
    })
  })
  return [...hits.values()]
    .sort((a, b) => b.score - a.score || a.first - b.first)
    .map(({ id, score, ranks }) => ({ id, score, ranks }))
}

/**
 * Merges keyword and semantic rows (each with an `id`) into one ranked list.
 * The row object comes from the keyword list when present (it carries the
 * full preview), else from the semantic one; `similarity` comes from the
 * semantic row. Adds `score` (RRF) and `matched_by`.
 */
export function mergeHybridRows<T extends Record<string, unknown>>(
  keyword: T[],
  semantic: T[],
  limit: number,
): (T & { similarity?: number; score: number; matched_by: ("keyword" | "semantic")[] })[] {
  const byId = new Map<string, { kw?: T; sem?: T }>()
  for (const r of keyword) byId.set(String(r.id), { ...byId.get(String(r.id)), kw: r })
  for (const r of semantic) byId.set(String(r.id), { ...byId.get(String(r.id)), sem: r })
  return rrfMerge([keyword.map((r) => String(r.id)), semantic.map((r) => String(r.id))])
    .slice(0, limit)
    .map((hit) => {
      const { kw, sem } = byId.get(hit.id)!
      const similarity = (sem as { similarity?: unknown } | undefined)?.similarity
      return {
        ...(kw ?? sem)!,
        ...(similarity != null && { similarity: Math.round(Number(similarity) * 100) / 100 }),
        score: Math.round(hit.score * 10000) / 10000,
        matched_by: [
          ...(hit.ranks[0] ? (["keyword"] as const) : []),
          ...(hit.ranks[1] ? (["semantic"] as const) : []),
        ],
      }
    })
}
