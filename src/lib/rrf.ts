/**
 * Reciprocal Rank Fusion (Cormack et al., 2009): merges ranked lists without
 * comparing their scores. Each list adds 1 / (k + rank) to an id, rank 1-based.
 * k = 60 is the usual constant. Ties keep the order in which ids first appear
 * (earlier lists first), so the result is deterministic.
 *
 * The MCP server has a copy (mcp-server/src/rrf.ts): it is a separate package.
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
