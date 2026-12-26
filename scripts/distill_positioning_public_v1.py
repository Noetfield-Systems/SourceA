#!/usr/bin/env python3
"""Distill public positioning markdown from the canonical platform SSOT."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
POSITIONING = ROOT / "sites/SourceA-landing/green-unified/data/sourcea-positioning-v1.json"
OUT = ROOT / "data/chatbot-knowledge/manual/positioning-public.md"


def main() -> int:
    if not POSITIONING.is_file():
        print(json.dumps({"ok": False, "error": f"missing {POSITIONING}"}))
        return 1
    pos = json.loads(POSITIONING.read_text(encoding="utf-8"))
    one_line = str(pos.get("one_line") or "").strip()
    if not one_line:
        print(json.dumps({"ok": False, "error": "one_line empty in positioning JSON"}))
        return 1

    pillars = pos.get("platform_pillars") or []
    pillar_lines = []
    for item in pillars:
        name = str(item.get("name") or "").strip()
        description = str(item.get("description") or "").strip()
        url = str(item.get("url") or "").strip()
        if name and description:
            suffix = f" ({url})" if url else ""
            pillar_lines.append(f"- **{name}:** {description}{suffix}")

    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    body = f"""---
lane: core
kind: positioning
updated: {now}
source_path: sites/SourceA-landing/green-unified/data/sourcea-positioning-v1.json
public: true
pinned: true
www_url: https://sourcea.app/
---

# SourceA positioning (public)

## One line

{one_line}

## What SourceA is

SourceA is a modular AI platform. It connects developer tools, AI workspaces, agents, workflows, integrations, evaluation and runtime operations. People can use individual capabilities or compose them into larger systems.

## Platform capabilities

{chr(10).join(pillar_lines)}

## App & Venture Studio

App & Venture Studio is one native environment within SourceA for creating, testing and launching applications and ventures. It is not the whole platform. Showcased independent ventures retain their own legal and IP boundaries.

## What SourceA is NOT

- Not a single-purpose app or Venture Studio.
- Not a services firm whose only product is implementation work.
- Not a generic ChatGPT wrapper.
- Not verification-only software; evaluation and proof are capabilities within the wider platform.

## What Forge is

Forge is the platform's developer and execution workspace. It is one capability within SourceA, not the platform tagline.

## Primary entry points

| Intent | URL |
|--------|-----|
| Explore the platform | `/sourcea/platform` |
| Build with Forge | `/sourcea/forge/terminal` |
| Use Chat Unify | `/unify/` |
| Evaluate | `/eval` |
| App & Venture Studio | `/apps` |
| Kernel | `/sourcea/kernel/` |
| Workflow capabilities | `/sourcea/loops/` |
"""
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(body.strip() + "\n", encoding="utf-8")
    print(json.dumps({
        "ok": True,
        "output": str(OUT.relative_to(ROOT)),
        "one_line": one_line,
        "pillar_count": len(pillar_lines),
        "chars": len(body),
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
