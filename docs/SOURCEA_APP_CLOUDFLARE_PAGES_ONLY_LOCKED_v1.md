# SourceA production at sourcea.app

[SourceA](https://sourcea.app/) is a modular AI platform published by the existing Cloudflare Pages project `sourcea-com`. The `sourcea-app-proxy-v1` Worker routes requests for `sourcea.app` to Pages and the existing API upstreams. Preserve this topology and verify every release on the public domain.

## Platform entry points

| Public route | Purpose |
| --- | --- |
| `/` | Modular SourceA platform homepage, generated from `founder-home.html` |
| `/sourcea/platform` | Platform architecture and capability map |
| `/apps` | App & Venture Studio, one environment within the platform |
| `/sourcea/forge/terminal` | Forge developer and execution workspace |
| `/unify/` | Chat Unify and connected AI workspaces |
| `/eval` | SourceA Boot evaluation |
| `/kernel/` | SourceA kernel and technical foundation |
| `/sourcea/loops/` | Cloud Workers and workflow capabilities |
| `www.sourcea.app` | Redirect to `sourcea.app` |

SourceA is not a single-purpose Venture Studio or a services firm. The platform spans developer tools, workspaces, agents, workflows, integrations, evaluation, runtime operations and App & Venture Studio. Implementation services are optional extensions, not the platform identity. Showcased independent ventures retain their own legal and IP boundaries.

## Canonical production release

The private [Sina Founder OS release workflow](https://github.com/Noetfield-Systems/sina_founder_os/actions/workflows/sourcea-cloudflare-release.yml) is the sole production credential and deployment path.

- Founder OS owns the account-level `CLOUDFLARE_API_TOKEN` and Cloudflare account ID.
- The workflow resolves the latest SourceA `main` commit for scheduled or manual releases. A manual run may supply an exact reviewed SHA.
- Founder OS builds the canonical Pages payload, deploys to the existing `sourcea-com` project, reads back the canonical deployment ID, verifies public routes and registers a durable receipt under [the SourceA receipt directory](https://github.com/Noetfield-Systems/sina_founder_os/tree/main/integrations/cloudflare/receipts/sourcea).
- The SourceA-local GitHub workflow is validation/staging only. It must never require a duplicate Cloudflare secret or deploy directly.
- Never copy the central credential into SourceA, a second GitHub environment or Railway. Do not change DNS or replace `sourcea-app-proxy-v1` as a deployment shortcut.

A release is complete only when its receipt records the deployed SourceA SHA and the public routes serve that release. A green build alone is not a production receipt.

[Previously verified central release receipt](https://github.com/Noetfield-Systems/sina_founder_os/blob/main/integrations/cloudflare/receipts/sourcea/48676504723-1.json)
