"""D6 read-only memory/git interface.

Allowlist-only git invocation: rev-parse / log / diff --stat. Any other
subcommand is refused before exec. No writes to repo or disk, no network,
no credentials. Output slots follow locked packet shape
(memory.slots[], producer D6; retrieval source per schema §3).
Memory-file reading is bounded (size cap, excerpt cap) and path-confined
to an explicit root the caller supplies.
"""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

_ALLOWED = frozenset({"rev-parse", "log", "diff"})
_MAX_MEMORY_BYTES = 64_000
_MAX_EXCERPT = 1_200


def _run_git(repo: Path, *args: str) -> tuple[int, str]:
    if not args or args[0] not in _ALLOWED:
        return 2, f"refused: git {args[0] if args else ''} not read-only allowlisted"
    if args[0] == "diff" and "--stat" not in args:
        return 2, "refused: only diff --stat is allowlisted"
    try:
        proc = subprocess.run(["git", "-C", str(repo), *args],
                              capture_output=True, text=True,
                              timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 1, str(exc)
    out = (proc.stdout or "").strip()
    return proc.returncode, out if proc.returncode == 0 else (
        (proc.stderr or "").strip() or out)


def read_git_history(repo_root: str | Path, *,
                     limit: int = 15) -> dict[str, Any]:
    root = Path(repo_root).expanduser().resolve()
    code, _ = _run_git(root, "rev-parse", "--is-inside-work-tree")
    if code != 0:
        return {"ok": False, "error": f"not a git work tree: {root}",
                "slots": [], "producer": "D6"}
    limit = max(1, min(int(limit), 100))
    code, out = _run_git(root, "log", f"-n{limit}",
                         "--format=%H|%s|%an|%aI")
    slots: list[dict[str, Any]] = []
    if code == 0 and out:
        for line in out.splitlines():
            parts = line.split("|", 3)
            if len(parts) < 4:
                continue
            sha, subject, author, ts = parts
            slots.append({"slot_id": f"git-{sha[:12]}",
                          "kind": "git_commit", "sha": sha,
                          "summary": subject.strip(),
                          "author": author.strip(),
                          "timestamp": ts.strip(),
                          "path": str(root), "producer": "D6"})
    return {"ok": True, "slots": slots, "producer": "D6",
            "read_only": True}


def read_memory_slots(memory_root: str | Path, *,
                      max_files: int = 20) -> dict[str, Any]:
    """Bounded, confined read of *.md memory notes -> memory.slots."""
    root = Path(memory_root).expanduser().resolve()
    if not root.is_dir():
        return {"ok": False, "error": f"memory root not a directory: {root}",
                "slots": [], "producer": "D6"}
    slots = []
    for path in sorted(root.rglob("*.md"))[:max(0, max_files)]:
        resolved = path.resolve()
        if root not in resolved.parents and resolved != root:
            continue  # symlink escape — skip, never follow out of root
        try:
            data = resolved.read_bytes()[:_MAX_MEMORY_BYTES]
        except OSError:
            continue
        slots.append({"slot_id": f"mem-{resolved.relative_to(root)}",
                      "kind": "memory_note",
                      "path": str(resolved),
                      "excerpt": data.decode("utf-8", "replace")
                      [:_MAX_EXCERPT],
                      "producer": "D6"})
    return {"ok": True, "slots": slots, "producer": "D6",
            "read_only": True}
