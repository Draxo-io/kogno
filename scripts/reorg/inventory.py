#!/usr/bin/env python3
"""Kogno UNI-08: read-only inventory of projects x Drive folders x Claude Code.

Cross-references
  - the Kogno projects and their resources (GET /api/context/projects with the
    context key: KOGNO_API_KEY / KOGNO_APP_URL), or a JSON file (--kogno-json);
  - the folders of Google Drive for desktop (to --depth levels), with the Drive
    id each folder carries (extended attribute com.google.drivefs.item-id#S);
  - the Claude Code memory directories in ~/.claude/projects, with the folder
    each one belongs to (the "cwd" of its sessions);
and prints a proposal table (Markdown, or --json): duplicated memory
directories for one folder written in NFC and NFD, linked folders that no
longer exist, missing or wrong .kogno.json files, folders and memory
directories linked to no project, projects without a folder.

It never changes anything (no file is written unless --out is given, and
only that file). Paths are compared in Unicode NFC.

  python3 scripts/reorg/inventory.py [--depth 3] [--drive-root PATH] [--claude-dir PATH]
                                     [--kogno-json FILE | --no-api] [--json] [--out FILE]
"""
import ctypes
import ctypes.util
import glob
import json
import os
import sys
import unicodedata
import urllib.error
import urllib.request

ARGS = sys.argv[1:]
N = lambda s: unicodedata.normalize("NFC", s)
D = lambda s: unicodedata.normalize("NFD", s)


def opt(name, default=None):
    if name in ARGS:
        i = ARGS.index(name)
        if i + 1 < len(ARGS):
            return ARGS[i + 1]
    return default


def encode(path):
    """Claude Code's directory name for a working folder."""
    return "".join(c if ("a" <= c <= "z" or "A" <= c <= "Z" or "0" <= c <= "9") else "-" for c in path)


def key(name):
    return N(name).strip().lower()


# ─── Drive ────────────────────────────────────────────────

_libc = None


def drive_id(path):
    """The Drive id Google Drive for desktop stores on the folder, or None (read-only getxattr)."""
    global _libc
    if sys.platform != "darwin":
        return None
    try:
        if _libc is None:
            _libc = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)
            _libc.getxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
            _libc.getxattr.restype = ctypes.c_ssize_t
        buf = ctypes.create_string_buffer(256)
        n = _libc.getxattr(path.encode("utf-8"), b"com.google.drivefs.item-id#S", buf, 256, 0, 0)
        return buf.raw[:n].decode("utf-8", "replace") if n > 0 else None
    except Exception:
        return None


def find_drive_root():
    given = opt("--drive-root")
    if given:
        return os.path.expanduser(given)
    for base in sorted(glob.glob(os.path.expanduser("~/Library/CloudStorage/GoogleDrive-*"))):
        for name in ("My Drive", "Meu Drive", "Mi unidad", "Mon Drive", "Il mio Drive"):
            p = os.path.join(base, name)
            if os.path.isdir(p):
                return p
    return None


def walk_drive(root, depth):
    """Folders down to `depth` levels: [{rel, path, id, kogno}], skipping hidden ones."""
    out = []

    def visit(path, rel, level):
        try:
            entries = sorted(os.listdir(path))
        except OSError:
            return
        for e in entries:
            if e.startswith(".") or e.startswith("Icon") or e in ("$RECYCLE.BIN",):
                continue
            full = os.path.join(path, e)
            if not os.path.isdir(full) or os.path.islink(full):
                continue
            r = f"{rel}/{e}" if rel else e
            k = os.path.join(full, ".kogno.json")
            kogno = None
            if os.path.isfile(k):
                try:
                    with open(k, encoding="utf-8") as fh:
                        kogno = json.load(fh)
                except (OSError, ValueError):
                    kogno = {"invalid": True}
            out.append({"rel": N(r), "path": full, "id": drive_id(full), "kogno": kogno, "nfd": e != N(e)})
            if level < depth:
                visit(full, r, level + 1)

    visit(root, "", 1)
    return out


# ─── Claude Code ──────────────────────────────────────────

def session_cwds(d):
    """Every folder the directory's sessions were opened in (first lines of each session), and the session count."""
    try:
        files = sorted(f for f in os.listdir(d) if f.endswith(".jsonl"))
    except OSError:
        return [], 0
    cwds = []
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
                            if cwd not in cwds:
                                cwds.append(cwd)
                            break
                    if i > 60:
                        break
        except OSError:
            continue
    return cwds, len(files)


def claude_dirs(base, known_paths):
    """Claude Code project directories with the folder each one is named after.

    `own` is the folder the directory name encodes: a session cwd whose NFC or
    NFD encoding is the name, else a known folder (Drive scan) that encodes to
    it — a memory copied there by an earlier reorganisation, whose sessions
    still say the old path. `form` says which spelling the name uses.
    """
    by_code = {}
    for p in known_paths:
        by_code.setdefault(encode(N(p)), (p, "NFC"))
        by_code.setdefault(encode(D(p)), (p, "NFD"))
    out = []
    if not os.path.isdir(base):
        return out
    for d in sorted(os.listdir(base)):
        full = os.path.join(base, d)
        if not os.path.isdir(full):
            continue
        if os.path.islink(full):
            out.append({"dir": d, "own": None, "form": None, "cwds": [], "copied": False, "sessions": 0, "memory": False, "link": os.readlink(full)})
            continue
        cwds, n = session_cwds(full)
        memory = os.path.isdir(os.path.join(full, "memory")) and bool(os.listdir(os.path.join(full, "memory")))
        own, form, copied = None, None, False
        for c in cwds:
            if d == encode(N(c)):
                own, form = c, "NFC"
            elif d == encode(D(c)) or d == encode(c):
                own, form = c, "NFD" if d == encode(D(c)) and encode(D(c)) != encode(N(c)) else "NFC"
            if own:
                break
        if not own and d in by_code:
            own, form = by_code[d]
            copied = bool(cwds)
        out.append({"dir": d, "own": own, "form": form, "cwds": cwds, "copied": copied, "sessions": n, "memory": memory, "link": None})
    return out


# ─── Kogno ────────────────────────────────────────────────

def kogno_projects():
    f = opt("--kogno-json")
    if f:
        with open(f, encoding="utf-8") as fh:
            data = json.load(fh)
        return data.get("projects", data), f"file {f}"
    if "--no-api" in ARGS:
        return None, "skipped (--no-api)"
    k = os.environ.get("KOGNO_API_KEY") or os.environ.get("MEMSAGE_API_KEY")
    url = (os.environ.get("KOGNO_APP_URL") or "https://kogno.app").rstrip("/")
    if not k:
        return None, "no KOGNO_API_KEY"
    req = urllib.request.Request(url + "/api/context/projects", headers={"Authorization": "Bearer " + k, "User-Agent": "kogno-inventory/1"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read().decode("utf-8")).get("projects", []), url
    except urllib.error.HTTPError as e:
        return None, f"{url} answered HTTP {e.code} (is this Kogno version deployed?)"
    except Exception as e:  # noqa: BLE001
        return None, f"{url} unreachable ({e.__class__.__name__})"


# ─── Cross-reference ──────────────────────────────────────

def main():
    depth = int(opt("--depth", "3"))
    root = find_drive_root()
    claude_base = os.path.expanduser(opt("--claude-dir", "~/.claude/projects"))
    home = os.path.expanduser("~")
    folders = walk_drive(root, depth) if root else []
    by_id = {f["id"]: f for f in folders if f["id"]}
    dirs = claude_dirs(claude_base, [f["path"] for f in folders] + [home])
    projects, kogno_source = kogno_projects()
    rows = []

    def row(kind, item, detail, proposal):
        rows.append({"kind": kind, "item": item, "detail": detail, "proposal": proposal})

    def short(p):
        if root and p and N(p).startswith(N(root) + "/"):
            return "Drive/" + N(p)[len(N(root)) + 1:]
        if p and N(p).startswith(N(home) + "/"):
            return "~/" + N(p)[len(N(home)) + 1:]
        return p or "?"

    # 1. Claude Code: one folder, several memory directories (its name in NFC and in NFD).
    by_own = {}
    for d in dirs:
        if d["own"]:
            by_own.setdefault(N(d["own"]), []).append(d)
    for own, ds in sorted(by_own.items()):
        if len(ds) > 1:
            names = ", ".join(f"…{x['dir'][-38:]} [{x['form']}] ({x['sessions']} sessions{', memory' if x['memory'] else ''})" for x in ds)
            canonical = encode(own)
            row("claude_nfc_duplicate", short(own), names,
                f"one folder, {len(ds)} memories: keep …{canonical[-30:]} (NFC), copy the other's memory/ files into it by hand, then replace the other by a link (each conversation in the app keeps its own history)")
        elif ds[0]["form"] == "NFD":
            row("claude_nfd_only", short(own), "…" + ds[0]["dir"][-50:], "named in NFD: a session opened with the NFC path starts without this memory — add a link with the NFC name")

    # 2. Memory directories whose folder no longer exists, and memories copied by an earlier reorganisation.
    for d in dirs:
        target = d["own"] or (d["cwds"][0] if d["cwds"] else None)
        if target and not any(os.path.exists(x) for x in (target, N(target), D(target))):
            row("claude_orphan", short(target), f"…{d['dir'][-50:]} ({d['sessions']} sessions{', memory' if d['memory'] else ''})",
                "the folder was moved or renamed: move this memory to the new path (apply-op does it with a link), or leave it as history")
        elif d["copied"]:
            olds = [c for c in d["cwds"] if N(c) != N(d["own"])]
            row("claude_copied", short(d["own"]), "sessions say " + ", ".join(short(c) for c in olds[:2]),
                "memory copied by the 2026-10-05 reorganisation; the conversations still open at the old path — nothing to do (future moves use apply-op: move + link)")

    # 3. Drive: two sibling folders whose names differ only in Unicode form.
    seen = {}
    for f in folders:
        seen.setdefault(f["rel"], []).append(f)
    for rel, fs in sorted(seen.items()):
        if len(fs) > 1:
            row("drive_nfc_duplicate", "Drive/" + rel, f"{len(fs)} folders with the same name in different Unicode forms", "merge them in Drive (keep the NFC one)")

    if projects is not None:
        linked_paths = []
        for p in projects:
            if p.get("archived"):
                continue
            label = f"{p.get('parentName')} › {p['name']}" if p.get("parentName") else p["name"]
            res = p.get("resources", [])
            drive_res = [r for r in res if r.get("type") == "DRIVE_FOLDER"]
            local_res = [r for r in res if r.get("type") == "LOCAL_FOLDER" and r.get("value")]
            if not drive_res and not local_res:
                # A folder with the project's name nearby is the obvious proposal.
                cands = [f for f in folders if key(f["rel"].split("/")[-1]) in [key(p["name"])] + [key(a) for a in p.get("aliases", [])]]
                row("project_no_folder", label, p["slug"],
                    f"link Drive/{cands[0]['rel']}" if len(cands) == 1 else ("several folders share its name: " + ", ".join("Drive/" + c["rel"] for c in cands[:3])) if cands else "create its folder (project page → Folders and links) or mark it as having none")
            for r in drive_res:
                f = by_id.get(r.get("externalId"))
                if f:
                    linked_paths.append((N(f["path"]), p))
                    k = f["kogno"]
                    if not k:
                        row("kogno_file_missing", label, "Drive/" + f["rel"], f"add .kogno.json {{\"slug\": \"{p['slug']}\"}} (apply-op write_kogno, or pick the folder in Kogno)")
                    elif k.get("invalid") or (k.get("slug") != p["slug"] and k.get("projectId") != p["id"]):
                        row("kogno_file_mismatch", label, f"Drive/{f['rel']} says {k.get('slug')}", f"rewrite it with slug {p['slug']}")
                elif r.get("externalId"):
                    row("drive_folder_not_found", label, r.get("label") or r.get("externalId"),
                        f"not found in the first {depth} levels of My Drive (deeper, in a shared drive, or removed) — check the link")
            for r in local_res:
                lp = os.path.expanduser(r["value"])
                if os.path.isdir(lp) or os.path.isdir(N(lp)) or os.path.isdir(D(lp)):
                    linked_paths.append((N(lp), p))
                else:
                    row("local_folder_missing", label, r["value"], "the folder was moved or removed: update the link")

        def project_of(path):
            path = N(path)
            best = None
            for lp, p in linked_paths:
                if path == lp or path.startswith(lp + "/"):
                    if not best or len(lp) > len(best[0]):
                        best = (lp, p)
            return best[1] if best else None

        # 4. Memory directories linked to no project.
        for d in dirs:
            own = d["own"]
            if own and os.path.exists(own) and not project_of(own) and N(own) != N(home):
                name = N(own).rstrip("/").split("/")[-1]
                cands = [p for p in projects if not p.get("archived") and key(name) in [key(p["name"])] + [key(a) for a in p.get("aliases", [])]]
                row("claude_unlinked", short(own), f"{d['sessions']} sessions{', memory' if d['memory'] else ''}",
                    f"link the folder to {cands[0]['slug']}" if len(cands) == 1 else "link it to a project (or leave it: not every folder is a project)")
        # 5. Drive folders (level 2+) linked to no project, with a project of the same name.
        for f in folders:
            if "/" not in f["rel"] or project_of(f["path"]):
                continue
            name = f["rel"].split("/")[-1]
            cands = [p for p in projects if not p.get("archived") and key(name) in [key(p["name"])] + [key(a) for a in p.get("aliases", [])]]
            if len(cands) == 1:
                row("drive_unlinked_named", "Drive/" + f["rel"], cands[0]["slug"], f"link it to {cands[0]['slug']} (same name)")

    summary = {
        "drive_root": root, "drive_folders_scanned": len(folders), "depth": depth,
        "drive_folders_with_id": sum(1 for f in folders if f["id"]),
        "kogno_json_files": sum(1 for f in folders if f["kogno"]),
        "claude_dirs": len(dirs), "claude_dirs_with_cwd": sum(1 for d in dirs if d["own"]),
        "claude_links": sum(1 for d in dirs if d["link"]),
        "kogno": kogno_source, "kogno_projects": len(projects) if projects is not None else None,
        "findings": {},
    }
    for r in rows:
        summary["findings"][r["kind"]] = summary["findings"].get(r["kind"], 0) + 1

    if "--json" in ARGS:
        text = json.dumps({"summary": summary, "rows": rows}, ensure_ascii=False, indent=1)
    else:
        lines = ["# Kogno inventory (read-only)", ""]
        lines.append(f"- Drive: {short(root) if root else 'not found'} — {summary['drive_folders_scanned']} folders to depth {depth} ({summary['drive_folders_with_id']} with a Drive id, {summary['kogno_json_files']} with .kogno.json)")
        lines.append(f"- Claude Code: {summary['claude_dirs']} memory directories ({summary['claude_dirs_with_cwd']} with a known folder, {summary['claude_links']} links)")
        lines.append(f"- Kogno: {summary['kogno']}" + (f" — {summary['kogno_projects']} projects" if projects is not None else " — Kogno-side checks skipped"))
        lines.append("")
        lines.append("| Kind | Count |")
        lines.append("|---|---|")
        for k, v in sorted(summary["findings"].items()):
            lines.append(f"| {k} | {v} |")
        lines += ["", "| # | Kind | Item | Detail | Proposal |", "|---|---|---|---|---|"]
        for i, r in enumerate(rows, 1):
            esc = lambda s: str(s).replace("|", "\\|")
            lines.append(f"| {i} | {r['kind']} | {esc(r['item'])} | {esc(r['detail'])} | {esc(r['proposal'])} |")
        text = "\n".join(lines) + "\n"

    out = opt("--out")
    if out:
        with open(out, "w", encoding="utf-8") as fh:
            fh.write(text)
        print(f"written to {out}")
    else:
        sys.stdout.write(text)


if __name__ == "__main__":
    main()
