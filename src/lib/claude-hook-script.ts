/**
 * claude-hook-script.ts
 * UNI-05: the Claude Code SessionStart hook (scripts/claude/kogno-context.sh),
 * served by GET /api/connect/install-script with the workspace's key and the
 * app's URL filled in (that URL is the default, no hosted fallback). Without
 * them it reads KOGNO_API_KEY / KOGNO_APP_URL.
 *
 * GENERATED from scripts/claude/kogno-context.sh — edit the .sh file, then
 * run `node scripts/sync-embedded-scripts.mjs`. A test fails when they differ.
 */

export const KOGNO_HOOK_SH = String.raw`#!/bin/bash
# Kogno SessionStart hook for Claude Code (UNI-05).
#
# Injects the context of the Kogno project this session's folder belongs to:
# open tasks, recent notes and decisions, people with their roles, resources.
#   1. the folder comes from the hook input (JSON on stdin, "cwd"), else
#      $CLAUDE_PROJECT_DIR, else $PWD — normalised to Unicode NFC;
#   2. walking up from it, the first .kogno.json names the project (slug);
#   3. otherwise Kogno resolves the folder (local folder resources, Drive
#      folder names, aliases) — GET /api/context?path=…
# A folder linked to no project gets one line: "This folder isn't linked to
# a Kogno project. Link it to X or create one?". Set KOGNO_HOOK_FALLBACK=global
# to also get the global briefing there.
#
# Successor of ~/.claude/scripts/kogno-context.sh (same key, same output).
# Needs KOGNO_API_KEY (Settings → Integrations → Claude Code hook) and
# optionally KOGNO_APP_URL (default https://kogno.app, the hosted instance; set KOGNO_APP_URL for a self-hosted one). Never fails a session:
# any error exits 0 without output.

KEY="$KOGNO_API_KEY"  # kogno:key
[ -z "$KEY" ] && KEY="$MEMSAGE_API_KEY"
URL="$KOGNO_APP_URL"  # kogno:url
[ -z "$URL" ] && URL="https://kogno.app"
[ -z "$KEY" ] && exit 0
command -v python3 >/dev/null 2>&1 || exit 0

KOGNO_HOOK_INPUT="$(cat 2>/dev/null)" KOGNO_KEY="$KEY" KOGNO_URL="$URL" python3 - <<'PY' 2>/dev/null
import json, os, sys, unicodedata, urllib.parse, urllib.request

def nfc(s):
    return unicodedata.normalize("NFC", s)

try:
    data = json.loads(os.environ.get("KOGNO_HOOK_INPUT") or "{}")
except ValueError:
    data = {}
cwd = data.get("cwd") or os.environ.get("CLAUDE_PROJECT_DIR") or os.getcwd()
cwd = nfc(os.path.abspath(os.path.expanduser(cwd)))
home = nfc(os.path.expanduser("~"))

slug = None
d = cwd
while True:
    f = os.path.join(d, ".kogno.json")
    if os.path.isfile(f):
        try:
            with open(f, encoding="utf-8") as fh:
                v = json.load(fh)
            slug = (v.get("slug") or v.get("projectId") or "").strip() or None
        except (OSError, ValueError):
            slug = None
        if slug:
            break
    parent = os.path.dirname(d)
    if parent == d or d == home:
        break
    d = parent

params = {"path": cwd, "home": home}
if slug:
    params["slug"] = slug
if os.environ.get("KOGNO_HOOK_FALLBACK") == "global":
    params["fallback"] = "global"
url = os.environ["KOGNO_URL"].rstrip("/") + "/api/context?" + urllib.parse.urlencode(params)
req = urllib.request.Request(url, headers={"Authorization": "Bearer " + os.environ["KOGNO_KEY"], "User-Agent": "kogno-hook/2"})
try:
    with urllib.request.urlopen(req, timeout=6) as r:
        text = r.read().decode("utf-8", "replace").strip()
except Exception:
    sys.exit(0)
if text:
    print(json.dumps({"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": text}}, ensure_ascii=False))
PY
exit 0
`

const KEY_LINE = 'KEY="$KOGNO_API_KEY"  # kogno:key'
const URL_FALLBACK = '[ -z "$URL" ] && URL="https://kogno.app"\n'
const URL_LINE = 'URL="$KOGNO_APP_URL"  # kogno:url'

/** The hook with the key and URL written in (both validated by the caller: [A-Za-z0-9_-] key, http(s) URL). */
export function kognoHookScript(opts: { key?: string; url?: string } = {}): string {
  let s = KOGNO_HOOK_SH
  if (opts.key) s = s.replace(KEY_LINE, `KEY="${opts.key}"  # written by Kogno; regenerate in Settings → Integrations`)
  // the passed URL is also the default: drop the hosted-instance fallback
  if (opts.url) s = s.replace(URL_LINE, `URL="${opts.url}"`).replace(URL_FALLBACK, "")
  return s
}
