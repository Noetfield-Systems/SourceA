# AI Console machine integration — SourceA

## Placement
AI Console is a first-class local machine inside Chat Unify, beside Prompt Forge, Verify & Act, Audit Trail, Proof Pack and the other SourceA machines. It is not a second standalone product or a separate task queue.

## Workflow
1. Create a task and choose enabled advisors.
2. Open their normal HTTPS websites in the user's browser. Authentication remains manual.
3. Calibrate the visible prompt composer for each enabled advisor, then send independent role-specific prompts.
4. Save replies by manual paste, clipboard capture, or a user-triggered visible Copy-button action.
5. Build a synthesis prompt, send it to a selected reasoning advisor, and parse its structured decision.
6. Use focused follow-up reviews when requested.
7. Review the decision, evidence gaps, disagreement and risks before approving a local export.

## Reliability and data protection (v1.1.0)
- The local workspace, advisor configuration, SQLite database, exports and approval receipts use owner-only POSIX directory/file permissions where supported.
- Writes use a temporary file, flush/fsync and atomic replace.
- SQLite uses a versioned schema and private database-file permissions.
- An append-only, hash-linked audit chain records task, response, decision, advisor-configuration and export events. The health endpoint verifies the chain and SQLite quick-check; exports are blocked when integrity verification fails.
- Every export includes a manifest with SHA-256 digests for the execution package, handoff, decision JSON and saved advisor-response snapshot. The bundle is verified after writing and before the approval record is finalized.
- Each approval references an immutable, uniquely named export directory and its manifest digest.
- Approval is scoped to exporting that exact hash; it is not code-execution, agent-dispatch, push or deployment authorization.
- Only `READY_FOR_EXECUTION` produces an implementation-candidate handoff. `ALIGNED`, `CONDITIONAL`, `DISPUTED`, `NEEDS_EVIDENCE` and `HUMAN_DECISION` produce REVIEW ONLY handoffs that explicitly prohibit repository changes.
- The local API rejects non-object JSON, malformed content lengths and POST bodies over 1.5 MB.

## Boundaries
- No provider API keys or direct provider API calls are added.
- Browser control uses visible keyboard/mouse/clipboard operations. It never inspects the DOM, scrapes pages or runs hidden browser automation.
- The private AI Console API is loopback + same-origin only and is disabled in cloud/Railway.
- Tasks, responses, decisions, approval records and exports remain under `~/.sina/ai-console/`.
- PyAutoGUI fail-safe stays enabled. Stop requests cancellation at the next safe checkpoint.
- Optional desktop dependencies: `python3 -m pip install --user -r scripts/ai-console-requirements-v1.txt`. On macOS, grant Accessibility permission to the Python runtime used by Chat Unify. Manual paste works without the optional automation packages.

## Validation
Run `pytest -q tests/test_ai_console_machine_v1.py` locally; the dedicated `AI Console Machine` GitHub Actions workflow runs the Python regression suite and byte-compilation on relevant pull requests and main-branch changes. Browser automation requires a real local macOS or Windows desktop and cannot be validated by public-web Playwright tests.
