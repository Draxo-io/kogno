/**
 * Label collision avoidance for the Milestones lanes (TML-01). Pure
 * functions, in pixels at the current zoom, so a zoom change re-packs.
 */

/** Average width of one character of the 11px UI font. */
export const CHAR_PX = 6.5
/** The widest a single milestone's label may get before it is cut with "…". */
export const MAX_LABEL_PX = 160

/** Estimated width of a text at 11px (no DOM: also runs on the server and in tests). */
export function estimateTextWidth(text: string, charPx: number = CHAR_PX): number {
  return Math.ceil([...text].length * charPx)
}

/** Cuts a label to at most `maxPx` (estimated), ending in "…"; the full title goes in a tooltip. */
export function truncateLabel(text: string, maxPx: number = MAX_LABEL_PX, charPx: number = CHAR_PX): string {
  const chars = [...text]
  const max = Math.max(1, Math.floor(maxPx / charPx))
  if (chars.length <= max) return text
  return `${chars.slice(0, Math.max(1, max - 1)).join("").trimEnd()}…`
}

/**
 * Greedy row packing by x: items sorted by their left edge go to the first
 * row whose last box ends at least `gap` px before they start, else to a new
 * row. Boxes are [start, end] in px (the mark plus its label).
 */
export function packRows<T extends { start: number; end: number }>(items: T[], gap = 0): (T & { row: number })[] {
  const rowsEnd: number[] = []
  return [...items]
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .map((it) => {
      let row = rowsEnd.findIndex((end) => end + gap <= it.start)
      if (row === -1) {
        row = rowsEnd.length
        rowsEnd.push(it.end)
      } else rowsEnd[row] = Math.max(rowsEnd[row], it.end)
      return { ...it, row }
    })
}

/** How many rows a packing uses (0 when empty). */
export function rowCount(items: { row: number }[]): number {
  return items.reduce((n, it) => Math.max(n, it.row + 1), 0)
}

/**
 * Where a bar's name sits so it stays visible: at the bar's start, or pinned
 * to the left edge of the visible area when the bar began before it, but
 * never past the bar's own end.
 */
export function stickyLabelOffset(barLeft: number, barWidth: number, labelWidth: number, viewLeft: number): number {
  const wanted = Math.max(0, viewLeft - barLeft)
  return Math.min(wanted, Math.max(0, barWidth - labelWidth))
}
