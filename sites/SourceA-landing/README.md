# SourceA platform site

**Platform-first product identity:** SourceA is a modular AI platform. App & Venture Studio is one environment within it; it is not the whole platform. Preserve SourceA's distinct public identity and the legal/product boundaries documented in the canonical site.

**Law:** `SOURCEA_ASSET_B_GOVERNED_AGENTIC_AUTOMATION_LOCKED_v1.md` · `SOURCEA_UNIFIED_PORTFOLIO_COMMERCIAL_SSOT_LOCKED_v3.1.md`

## Canonical site

Source files live in `green-unified/`. The public home is generated from `founder-home.html`, with `platform.html` as the capability overview.

Local design loop:

```bash
bash SourceA-landing/green-unified/scripts/run-recipe.sh
bash SourceA-landing/green-unified/scripts/run-recipe.sh --open --e2e
bash SourceA-landing/green-unified/open.sh
```

Live: `https://sourcea.app/`

## Production deployment

Sina Founder OS owns the Cloudflare credential, the existing `sourcea-com` Pages deployment and the durable production receipt. SourceA's own Actions workflow only stages and validates. It must not expect a duplicate `CLOUDFLARE_API_TOKEN` secret or deploy independently.

## Platform surface

- Forge and developer tools
- Kernel and runtime
- Chat Unify and AI Console workspaces
- Cloud Workers, connectors and workflow loops
- Evaluation, observability and proof
- App & Venture Studio
- Optional scoped implementation support

Witness BC remains a separate venture and brand.
