/**
 * apply-op-script.ts
 * UNI-08: the local script of a reorganisation, served by
 * GET /api/projects/operations/<id>/script with the plan embedded.
 *
 * GENERATED from scripts/reorg/apply-op.py — edit the .py file, then run
 * `node scripts/sync-embedded-scripts.mjs`. A test fails when they differ.
 */

export const APPLY_OP_PY = String.raw`#!/usr/bin/env python3
"""Kogno UNI-08: the local side of a project reorganisation.

Kogno applies the Kogno side of a rename / move / promote / merge / split on
the server. What lives on your Mac (the Drive folder through Google Drive for
desktop, the Claude Code memory in ~/.claude/projects, .kogno.json) is done
by this script, which you run yourself:

  python3 apply-op.py [plan.json]              dry run: prints every step and checks it
  python3 apply-op.py [plan.json] --apply      does it, writing an undo file first
  python3 apply-op.py --undo UNDO.json         dry run of the undo
  python3 apply-op.py --undo UNDO.json --apply reverts what --apply did

Options:
  --drive-root PATH   your "My Drive" folder (default: found under ~/Library/CloudStorage)
  --claude-dir PATH   Claude Code's projects folder (default: ~/.claude/projects)
  --undo-dir PATH     where the undo file goes (default: the current folder)

Rules: nothing is ever deleted. Folders are moved (and moved back by --undo);
a Claude Code memory directory is moved to the new path and a link is left at
the old one, so conversations opened at the old path keep working. Every new
path is written in Unicode NFC. --apply stops before the first step when any
check fails. The plan comes from Kogno (PLAN_B64 below when downloaded from
the app, or a plan.json file).
"""
import base64
import datetime
import glob
import json
import os
import shutil
import subprocess
import sys
import unicodedata

PLAN_B64 = ""  # filled in by Kogno when the script is downloaded from the app

N = lambda s: unicodedata.normalize("NFC", s)
ARGS = sys.argv[1:]
APPLY = "--apply" in ARGS


def opt(name, default=None):
    if name in ARGS:
        i = ARGS.index(name)
        if i + 1 < len(ARGS):
            return ARGS[i + 1]
    return default


def encode(path):
    """Claude Code's directory name for a working folder."""
    return "".join(c if ("a" <= c <= "z" or "A" <= c <= "Z" or "0" <= c <= "9") else "-" for c in path)


def find_drive_root():
    given = opt("--drive-root")
    if given:
        return N(os.path.expanduser(given))
    for base in sorted(glob.glob(os.path.expanduser("~/Library/CloudStorage/GoogleDrive-*"))):
        for name in ("My Drive", "Meu Drive", "Mi unidad", "Mon Drive", "Il mio Drive"):
            p = os.path.join(base, name)
            if os.path.isdir(p):
                return p
    return None


def real_path(path):
    """The path as spelled on disk (NFC or NFD), or None when it does not exist."""
    if os.path.lexists(path):
        return path
    parts = N(path).split("/")
    cur = "/" if path.startswith("/") else ""
    for part in [p for p in parts if p]:
        nxt = os.path.join(cur, part)
        if os.path.lexists(nxt):
            cur = nxt
            continue
        try:
            match = [e for e in os.listdir(cur or ".") if N(e) == N(part)]
        except OSError:
            return None
        if not match:
            return None
        cur = os.path.join(cur, match[0])
    return cur


def drive_id(path):
    """Google Drive for desktop's id of a file (extended attribute), or None."""
    try:
        out = subprocess.run(["xattr", "-p", "com.google.drivefs.item-id#S", path], capture_output=True, text=True, timeout=5)
        return out.stdout.strip() or None if out.returncode == 0 else None
    except Exception:
        return None


def session_cwd(d):
    """The folder a Claude Code project directory belongs to (from its sessions), or None."""
    try:
        files = sorted(f for f in os.listdir(d) if f.endswith(".jsonl"))
    except OSError:
        return None
    for f in files:
        try:
            with open(os.path.join(d, f), encoding="utf-8", errors="replace") as fh:
                for i, line in enumerate(fh):
                    if '"cwd"' in line:
                        try:
                            cwd = json.loads(line).get("cwd")
                        except ValueError:
                            cwd = None
                        if cwd:
                            return cwd
                    if i > 60:
                        break
        except OSError:
            continue
    return None


def load_plan():
    if PLAN_B64:
        return json.loads(base64.b64decode(PLAN_B64).decode("utf-8"))
    files = [a for a in ARGS if a.endswith(".json") and a != opt("--undo")]
    if not files:
        raise SystemExit("No plan: download the script from Kogno, or pass plan.json")
    with open(files[0], encoding="utf-8") as fh:
        return json.load(fh)


def place(p, drive_root):
    if p["root"] == "drive":
        if not drive_root:
            return None
        return N(os.path.join(drive_root, p["rel"]))
    return N(os.path.expanduser(p["path"]))


def run_undo(path):
    with open(path, encoding="utf-8") as fh:
        undo = json.load(fh)
    steps = list(reversed(undo["steps"]))
    print(f"Undo of {undo.get('title', 'operation')} ({len(steps)} steps){'' if APPLY else ' — dry run'}")
    freed = set()  # dry run: paths an earlier undo step frees (a removed link)
    for s in steps:
        kind = s[0]
        if kind == "mv":
            _, moved_to, came_from = s
            ok = os.path.lexists(moved_to) and (not os.path.lexists(came_from) or came_from in freed)
            print(f"  {'ok ' if ok else 'ERR'} move back {moved_to} → {came_from}")
            if APPLY and ok:
                os.makedirs(os.path.dirname(came_from), exist_ok=True)
                shutil.move(moved_to, came_from)
        elif kind == "symlink":
            ok = os.path.islink(s[1])
            print(f"  {'ok ' if ok else 'ERR'} remove link {s[1]}")
            freed.add(s[1])
            if APPLY and ok:
                os.unlink(s[1])
        elif kind == "rmdir":
            empty = os.path.isdir(s[1]) and not [f for f in os.listdir(s[1]) if not f.startswith(".")]
            print(f"  {'ok ' if empty else 'skip'} remove empty folder {s[1]}")
            if APPLY and empty:
                shutil.rmtree(s[1])
        elif kind == "file":
            _, fpath, previous = s
            print(f"  ok  restore {fpath}" if previous is not None else f"  ok  remove {fpath} (written by the script)")
            if APPLY:
                if previous is None:
                    if os.path.isfile(fpath):
                        os.unlink(fpath)
                else:
                    with open(fpath, "w", encoding="utf-8") as fh:
                        fh.write(previous)
    if not APPLY:
        print("\nDry run: nothing changed. Run again with --apply to undo.")


def main():
    if opt("--undo"):
        return run_undo(opt("--undo"))

    plan = load_plan()
    drive_root = find_drive_root()
    claude_dir = N(os.path.expanduser(opt("--claude-dir", "~/.claude/projects")))
    steps = plan.get("fs", [])
    print(f"# {plan.get('title', 'Kogno operation')}  ({plan.get('operationId', 'no id')})")
    print(f"Drive:       {drive_root or 'NOT FOUND (pass --drive-root)'}")
    print(f"Claude Code: {claude_dir}")
    print(f"Mode:        {'APPLY' if APPLY else 'dry run (nothing changes)'}\n")
    for line in plan.get("kogno", []):
        print(f"  [Kogno, already applied] {line}")
    for line in plan.get("manual", []):
        print(f"  [by hand] {line}")
    for line in plan.get("warnings", []):
        print(f"  [note] {line}")
    print()

    created = set()  # folders an earlier step will create
    moved = {}       # from → to of earlier moves (later steps may refer to either)
    checks = []
    claude_moves = []
    sessions = {}
    if os.path.isdir(claude_dir):
        for d in sorted(os.listdir(claude_dir)):
            full = os.path.join(claude_dir, d)
            if os.path.isdir(full) and not os.path.islink(full):
                sessions[d] = session_cwd(full)

    for i, st in enumerate(steps, 1):
        op = st["op"]
        problem = None
        if op == "mv":
            src, dst = place(st["from"], drive_root), place(st["to"], drive_root)
            rsrc = real_path(src) if src else None
            if not src or not dst:
                problem = "Drive folder not found on this Mac"
            elif not rsrc:
                problem = "source does not exist"
            elif real_path(dst):
                problem = "destination already exists"
            elif not (real_path(os.path.dirname(dst)) or os.path.dirname(dst) in created):
                problem = "destination's parent folder does not exist"
            elif st["from"].get("driveId") and drive_id(rsrc) not in (None, st["from"]["driveId"]):
                problem = "this is not the folder Kogno has (Drive id differs)"
            checks.append((i, st, problem, rsrc, dst))
            if not problem:
                moved[src] = dst
                if st.get("claude"):
                    for d, cwd in sessions.items():
                        if not cwd:
                            hit = d in (encode(N(src)), encode(unicodedata.normalize("NFD", src)))
                            rest = ""
                        else:
                            c = N(cwd)
                            hit = c == N(src) or c.startswith(N(src) + "/")
                            rest = c[len(N(src)):] if hit else ""
                        if hit:
                            new_cwd = N(dst + rest)
                            target = os.path.join(claude_dir, encode(new_cwd))
                            claude_moves.append((d, cwd or src, new_cwd, target, os.path.lexists(target)))
        elif op == "mkdir":
            at = place(st["at"], drive_root)
            if not at:
                problem = "Drive folder not found on this Mac"
            elif real_path(at):
                problem = None  # already there: nothing to do
            elif not (real_path(os.path.dirname(at)) or os.path.dirname(at) in created):
                problem = "parent folder does not exist"
            if at and not real_path(at):
                created.add(at)
            checks.append((i, st, problem, None, at))
        elif op == "write_kogno":
            at = place(st["at"], drive_root)
            exists = at and (real_path(at) or at in created or at in moved.values())
            if not exists:
                problem = "folder does not exist"
            checks.append((i, st, problem, None, at))

    for i, st, problem, src, dst in checks:
        desc = {"mv": lambda: f"move {src} → {dst}", "mkdir": lambda: f"create folder {dst}",
                "write_kogno": lambda: f"write {dst}/.kogno.json ({st['content']['slug']})"}[st["op"]]()
        print(f"  {'ok ' if not problem else 'ERR'} {i}. {desc}" + (f"  ← {problem}" if problem else ""))
    for d, old, new, target, clash in claude_moves:
        print(f"  {'ok ' if not clash else 'ERR'} Claude Code: {d}\n        {old} → {new}" + ("  ← a memory directory already exists for the new path (merge by hand)" if clash else "  (a link stays at the old name)"))
    if not checks and not claude_moves:
        print("  Nothing to do on this Mac.")

    problems = [c for c in checks if c[2]] + [m for m in claude_moves if m[4]]
    if not APPLY:
        print(f"\nDry run: {len(problems)} problem(s). Nothing changed. Close Claude Code sessions in these folders, then run again with --apply.")
        return
    if problems:
        raise SystemExit(f"\nStopped before changing anything: {len(problems)} problem(s) above.")

    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    undo_path = os.path.join(opt("--undo-dir", os.getcwd()), f"kogno-op-{plan.get('operationId', 'local')}-undo-{stamp}.json")
    undo = {"title": plan.get("title"), "operationId": plan.get("operationId"), "createdAt": stamp, "steps": []}

    def save():
        with open(undo_path, "w", encoding="utf-8") as fh:
            json.dump(undo, fh, ensure_ascii=False, indent=1)

    save()
    print(f"\nUndo file: {undo_path}")
    for i, st, _, src, dst in checks:
        if st["op"] == "mv":
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.move(src, dst)
            undo["steps"].append(["mv", dst, src])
        elif st["op"] == "mkdir":
            if not real_path(dst):
                os.makedirs(dst)
                undo["steps"].append(["rmdir", dst])
        elif st["op"] == "write_kogno":
            folder = real_path(dst) or dst
            fpath = os.path.join(folder, ".kogno.json")
            previous = None
            if os.path.isfile(fpath):
                with open(fpath, encoding="utf-8") as fh:
                    previous = fh.read()
            with open(fpath, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(st["content"], ensure_ascii=False, indent=2) + "\n")
            undo["steps"].append(["file", fpath, previous])
        save()
        print(f"  done {i}")
    for d, old, new, target, _ in claude_moves:
        src_dir = os.path.join(claude_dir, d)
        shutil.move(src_dir, target)
        undo["steps"].append(["mv", target, src_dir])
        os.symlink(os.path.basename(target), src_dir)
        undo["steps"].append(["symlink", src_dir])
        save()
        print(f"  done Claude Code {d}")
    print(f"\nApplied. To revert: python3 {os.path.basename(sys.argv[0])} --undo '{undo_path}' --apply")


if __name__ == "__main__":
    main()
`

export const PLAN_PLACEHOLDER = 'PLAN_B64 = ""  # filled in by Kogno when the script is downloaded from the app'

/** The script with `plan` embedded (base64 JSON), ready to download and run. */
export function applyOpScript(plan: unknown): string {
  const b64 = Buffer.from(JSON.stringify(plan), "utf8").toString("base64")
  return APPLY_OP_PY.replace(PLAN_PLACEHOLDER, `PLAN_B64 = "${b64}"  # embedded by Kogno`)
}
