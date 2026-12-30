/**
 * claude-paths.ts
 * UNI-05 / UNI-08: Claude Code keeps each folder's memory and sessions in
 * `~/.claude/projects/<encoded path>`, where every character other than an
 * ASCII letter or digit becomes "-". A "ç" typed in NFC ("ç", one character)
 * and in NFD ("c" + combining cedilla) therefore encode differently — "--"
 * vs "c-" — and the same folder ends up with two memory directories.
 *
 * Same rule as scripts/reorg/apply-op.py and scripts/reorg/inventory.py.
 * Pure module.
 */

/** The directory name Claude Code uses for a working folder (exactly as typed: no normalisation). */
export function claudeProjectDirName(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, "-")
}

/** Both spellings a path may have been opened with: [NFC, NFD] (one entry when they agree). */
export function claudeProjectDirVariants(path: string): string[] {
  const nfc = claudeProjectDirName(path.normalize("NFC"))
  const nfd = claudeProjectDirName(path.normalize("NFD"))
  return nfc === nfd ? [nfc] : [nfc, nfd]
}

/** True when the path is written in NFD somewhere (it would get a second memory directory). */
export function hasUnicodeVariants(path: string): boolean {
  return path.normalize("NFC") !== path.normalize("NFD")
}
