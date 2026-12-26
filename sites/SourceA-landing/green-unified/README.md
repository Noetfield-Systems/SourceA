# SourceA platform site (canonical)

**SourceA is a modular AI platform** for building, connecting, evaluating and operating intelligent products, agents, workflows and ventures. The App & Venture Studio is one native environment inside the platform, not its entire identity.

## Platform capabilities

- **Forge & developer tools:** scope, build and review applications, agents and workflows.
- **Kernel & runtime:** reusable execution, context, APIs and core platform capabilities.
- **Chat Unify & AI Console:** AI workspaces, session review, advisor comparison and local desktop decision tools.
- **Cloud Workers & workflows:** background execution, connectors and operational loops.
- **Evaluation & proof:** SourceA Boot, quality checks, execution records and replayable evidence.
- **App & Venture Studio:** create, test and launch applications and independent venture concepts on the wider platform.

The public site is built from the canonical source files in `sites/SourceA-landing/green-unified/`. The root page is generated from `founder-home.html`; `platform.html` is the detailed platform overview.

## Local design and validation

The local run recipe is useful for desktop iteration and visual QA:

```bash
bash SourceA-landing/green-unified/scripts/run-recipe.sh
bash SourceA-landing/green-unified/scripts/run-recipe.sh --open --e2e
bash SourceA-landing/green-unified/open.sh
```

The desktop loop receipt lives at `~/.sina/sourcea-landing-run-receipt-v1.json`. These local paths are not the canonical public deployment path.

## Production release

Production publication belongs to Sina Founder OS and its existing `sourcea-cloudflare-release.yml` workflow. That workflow uses the central Cloudflare credential, deploys the current SourceA main revision to the existing Pages project `sourcea-com`, verifies `sourcea.app` and records a durable receipt. This repository's Actions workflow stages and validates the Pages payload only; no duplicate SourceA Cloudflare secret is required.

See [the locked production route and release contract](../../docs/SOURCEA_APP_CLOUDFLARE_PAGES_ONLY_LOCKED_v1.md).

## Brand and product boundaries

- Public product brand: **SourceA**.
- App & Venture Studio is one capability within SourceA.
- Showcased MIRRA and Atelier remain independent founder ventures. Their appearance in the Studio does not assert SourceA ownership, financing or commercial results.
- Optional implementation engagements may support users of the platform but do not define the platform.
