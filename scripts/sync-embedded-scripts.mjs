// The app serves two local scripts with values filled in: the reorganisation
// script (scripts/reorg/apply-op.py, plan embedded) and the Claude Code hook
// (scripts/claude/kogno-context.sh, key embedded). Their text lives in
// src/lib as String.raw constants; this copies the files into them.
// Run after editing either script:  node scripts/sync-embedded-scripts.mjs
// (src/lib/__tests__/embedded-scripts.test.ts fails while they differ).
import { readFileSync, writeFileSync } from "node:fs"

const pairs = [
  ["./reorg/apply-op.py", "../src/lib/reorg/apply-op-script.ts", "APPLY_OP_PY"],
  ["./claude/kogno-context.sh", "../src/lib/claude-hook-script.ts", "KOGNO_HOOK_SH"],
]
for (const [src, dst, name] of pairs) {
  const text = readFileSync(new URL(src, import.meta.url), "utf8")
  if (text.includes("`") || text.includes("${")) throw new Error(`${src} may not contain backticks or \${ (it is embedded in String.raw)`)
  const target = new URL(dst, import.meta.url)
  const ts = readFileSync(target, "utf8")
  const open = `export const ${name} = String.raw\``
  const start = ts.indexOf(open) + open.length
  const end = ts.indexOf("`\n", start)
  writeFileSync(target, ts.slice(0, start) + text + ts.slice(end))
  console.log(`${dst} updated`)
}
