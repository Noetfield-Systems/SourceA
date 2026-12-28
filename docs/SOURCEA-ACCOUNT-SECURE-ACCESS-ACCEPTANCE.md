# SourceA account and credential-boundary acceptance

Source-only account/workspace candidate. It preserves the existing SourceA developer, Forge Terminal, Graph Studio, agent/workflow and dispatch product boundaries. It does not create another permit or runner.

## Fixed source defects

- Browser localStorage profile markers and the former local guest flow were treated as authentication. Private UI now requires current Supabase provider-verified, non-anonymous identity; account change clears the former profile projection. Public guest stays public.
- The recovery flow now handles the canonical PKCE callback and SDK recovery state, verifies the same account, updates its password and signs out. Browser password-manager fields use standard autocomplete. Callback credentials are removed from the URL. Untrusted redirects fail closed.
- Browser sign-in no longer implies local Forge pairing, workspace provisioning, or forwarding account information to localhost. Browser profile is explicitly browser-only.
- Existing advisory chat no longer silently includes account/project/path data. Manual advisory sharing consent is required, likely secrets are filtered (heuristic only; a safe secret surface is mandatory), no user token is forwarded, and the explicitly configured existing advisory owner is the only permitted destination.
- Secure Access is visibly separate and links to the existing owner-controlled review entry. No secret text is solicited. A signed request, opaque binding and receipt are required before claiming native credential integration.

## Authority and dispatch

Account sign-in is not a Governor permit. The canonical Governor currently supports signed, tenant-scoped webpage repair, and Graph Studio's existing access-JWT BFF only allows authenticated read/validate while Publish/Run is denied. Preserve that boundary, pending native DecisionRecord, Company OS admission, Governor permit, budget, scoped worker lease, independent artifact verification and durable receipt. Browser cannot grant these. No direct credential store, runner, or competing dispatch engine was created.

## Acceptance

Offline VM fixture covers forged profile, guest isolation, account switch, provider revocation, canonical callback, recovery and mismatch, open redirect, signout failure, advisory consent and credential filtering, and no implicit profile/identity transfer. Run `node --test scripts/test_sourcea_account_workspace_security_v1.cjs`. The public verifier only tests anonymous/guest boundary and states no real provider sign-in was tested.

Actual hosted account sign-in (Google/GitHub/password/magic/reset), paired native workspace, signed Secure Access challenge/receipt, real dispatch and hosted full-cycle receipt all remain **UNVERIFIED**. No live provider request, deployment, or production change is performed by this candidate. No authentication token or password is collected by this candidate outside the provider sign-in/reset form.
