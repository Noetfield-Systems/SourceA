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
7. Require explicit human approval before exporting the execution package and coding-agent handoff.

## Boundaries
- No provider API keys or direct provider API calls are added.
- Browser control uses visible keyboard/mouse/clipboard operations. It never inspects the DOM, scrapes pages or runs hidden browser automation.
- The private AI Console API is loopback + same-origin only and is disabled in cloud/Railway.
- Tasks, responses, decisions, approval records and exports remain under `~/.sina/ai-console/`.
- Approval authorizes export only. This machine does not execute code, dispatch agents, push commits or deploy.
- PyAutoGUI fail-safe stays enabled. Stop requests cancellation at the next safe checkpoint.
- Optional desktop dependencies: `python3 -m pip install --user -r scripts/ai-console-requirements-v1.txt`. On macOS, grant Accessibility permission to the Python runtime used by Chat Unify. Manual paste works without the optional automation packages.
