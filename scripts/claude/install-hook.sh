#!/bin/bash
# Installs the project-aware Kogno hook (UNI-05) for Claude Code.
#
#   bash scripts/claude/install-hook.sh           dry run: shows what would change
#   bash scripts/claude/install-hook.sh --apply   installs, keeping a backup + undo file
#   bash scripts/claude/install-hook.sh --undo    restores the previous hook (dry run unless --apply)
#
# It copies scripts/claude/kogno-context.sh to ~/.claude/scripts/kogno-context.sh
# (the path the SessionStart hook in ~/.claude/settings.json already runs).
# settings.json itself is never edited: when the hook is not registered there,
# the block to add is printed. The key stays in KOGNO_API_KEY (your shell).

set -u
APPLY=0; UNDO=0
for a in "$@"; do
  case "$a" in
    --apply) APPLY=1 ;;
    --undo) UNDO=1 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/kogno-context.sh"
DEST_DIR="$HOME/.claude/scripts"
DEST="$DEST_DIR/kogno-context.sh"
SETTINGS="$HOME/.claude/settings.json"
UNDO_FILE="$DEST_DIR/.kogno-context.undo"

if [ "$UNDO" = 1 ]; then
  if [ ! -f "$UNDO_FILE" ]; then echo "Nothing to undo ($UNDO_FILE not found)."; exit 0; fi
  BACKUP="$(cat "$UNDO_FILE")"
  if [ -n "$BACKUP" ] && [ -f "$BACKUP" ]; then echo "Would restore $BACKUP → $DEST"; else echo "Would remove $DEST (there was no hook before)"; fi
  [ "$APPLY" = 1 ] || { echo "Dry run: nothing changed. Add --apply to undo."; exit 0; }
  if [ -n "$BACKUP" ] && [ -f "$BACKUP" ]; then cp -p "$BACKUP" "$DEST"; else rm -f "$DEST"; fi
  rm -f "$UNDO_FILE"
  echo "Restored."
  exit 0
fi

echo "Kogno hook installer — $([ "$APPLY" = 1 ] && echo APPLY || echo 'dry run (nothing changes)')"
echo "  source:      $SRC"
echo "  destination: $DEST"
if [ -f "$DEST" ]; then
  if cmp -s "$SRC" "$DEST"; then echo "  The installed hook is already this version. Nothing to do."; exit 0; fi
  STAMP="$(date +%Y%m%d-%H%M%S)"
  BACKUP="$DEST.bak-$STAMP"
  echo "  current hook will be kept as $BACKUP"
  echo "  differences (installed → new):"
  diff -u "$DEST" "$SRC" | sed 's/^/    /' | head -40
else
  BACKUP=""
  echo "  no hook installed yet"
fi

if [ -f "$SETTINGS" ] && grep -q "kogno-context.sh" "$SETTINGS"; then
  echo "  settings.json already runs kogno-context.sh on SessionStart — not touched."
else
  echo "  settings.json does not run it yet. Add this to $SETTINGS (merge into \"hooks\"):"
  cat <<'JSON'
    "hooks": { "SessionStart": [{ "hooks": [{ "type": "command", "command": "bash ~/.claude/scripts/kogno-context.sh", "timeout": 10, "statusMessage": "Loading Kogno context..." }] }] }
JSON
fi
[ -n "${KOGNO_API_KEY:-}" ] && echo "  KOGNO_API_KEY is set." || echo "  KOGNO_API_KEY is NOT set: copy the key from Kogno → Settings → Integrations into ~/.zshrc."

if [ "$APPLY" != 1 ]; then echo "Dry run: nothing changed. Run again with --apply to install."; exit 0; fi
mkdir -p "$DEST_DIR"
[ -n "$BACKUP" ] && cp -p "$DEST" "$BACKUP"
printf '%s' "$BACKUP" > "$UNDO_FILE"
cp "$SRC" "$DEST"
chmod +x "$DEST"
echo "Installed. Undo: bash $0 --undo --apply"
