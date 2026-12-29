# SourceA pre-LLM D4/D5/D6 — local conformance build (NOT pushed)

Built 2026-12-29 as read-only-verification follow-up. **SourceA main already
contains D1–D16 code** under `scripts/pre_llm/` (verified via GitHub API), so
this is deliberately **not** a parallel replacement module set. It is a
deterministic, credential-free, network-free conformance implementation of:

- **D4 Intent Engine** — `pre_llm/intent_engine/` — goal class + ambiguity
  tree + missing context, emitting the locked packet `intent` shape
  (`brain-os/law/LLM_CONTEXT_PACKET_SCHEMA_LOCKED_v1.md` §3: producer D4,
  gate-required `intent.goal_class`).
- **D5 Vector Retrieval (local-only scaffold)** — `pre_llm/vector_retrieval/`
  — SHA-256 hash embedding + cosine retrieval over in-memory chunks.
  Explicitly `semantic: false`; no env/vault secret reading, no network
  (contrast existing `embedding_provider.py`, which hydrates
  `~/.sina/secrets.env` and calls Voyage/OpenAI when keys exist).
- **D6 Memory+Git bridge (read-only interface)** —
  `pre_llm/memory_git_bridge/` — allowlisted read-only git commands only
  (`rev-parse`, `log`, `diff --stat`); no writes, ever.
- **Packet gate** — `pre_llm/context_packet/gate.py` — the locked schema §4
  dispatch-eligibility checks implemented literally (9 checks), including
  `tokens_used <= token_limit`, which the existing `validate_packet()`
  does not check (it only checks `token_limit > 0`).

## Defects in existing main this package fixes / tests against

1. `scripts/pre_llm/intent_engine/intent_engine.py`: `input_hash` uses
   Python `hash()` — randomized per process for strings, so the same input
   hashes differently across runs. Here: SHA-256 hex.
2. `scripts/pre_llm/vector_retrieval/embedding_provider.py`: reads
   `~/.sina/secrets.env` and calls external embedding APIs when keys are
   present — not local/credential-free by default. Here: hash-only.
3. `scripts/pre_llm/context_packet/schema.py`: `validate_packet()` gate
   check for compression is `token_limit > 0` only; locked §4.7 requires
   `tokens_used <= token_limit`. Also `hydrate_from_disk_substrate()`
   hardcodes `readiness.required_fields_ok: False` (fail-closed, safe, but
   never true even for a complete packet).

## Run tests

```bash
cd ~/workspace/g0-fanout/sourcea
python3 -m unittest discover -s tests -v
```

No LLM, no credentials, no network, no writes outside the test temp dirs.
