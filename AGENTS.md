# DimiLinks API Docs — Contributor & Agent Guide

## Scope & Structure

- Public Mintlify documentation site for `https://docs.dimilinks.com/` (`docs.json`, `api-reference/openapi.json`, `data/supported-models.json`).
- **Chinese primary source**: root `index.mdx`, `quickstart.mdx`, `guides/`, `integrations/`, `api-reference/`, `models/`.
- **Localization discipline**: edit Chinese primary source first, then synchronize `en/` and `jp/` keeping identical page sets and structural signatures.
- **URL stability**: whenever a published route moves or retires, add a redirect in `docs.json` (`redirects`) to prevent 404s.

## Verification Gates

Run before committing or opening a PR:

- `node scripts/verify-docs.mjs` — full check (tri-lingual parity, links, redirects, OpenAPI bindings, public terminology guard).
- `node scripts/verify-docs.mjs --cn-only` — Chinese-primary check while drafting before translations land.
- `node scripts/check-live-drift.mjs` — read-only drift check against live `https://api-direct.dimilinks.com/api/pricing` and `/api/status`.
- `mint dev` / `mint broken-links` — optional local Mintlify preview and link check.

## Model & Pricing Discipline

- Treat `GET https://api-direct.dimilinks.com/api/pricing` as runtime truth; refresh `data/supported-models.json` when models or groups change.
- Concentrate full model catalogs and pricing tables in `models/overview.mdx` and `api-reference/groups-and-pricing.mdx`; keep other guides pinned to a few evergreen flagship models.
- Never hardcode stale models or tell users to cache `/api/pricing` forever solely by `pricing_version`.

## Public Safety & Terminology Red Lines

- **Public repository**: never commit API keys, tokens, credentials, test accounts, internal hostnames/IPs, or internal workflow drafts.
- **External terminology**: describe behavior strictly from the public DimiLinks API perspective; never mention internal routing, sourcing, or internal model alias conventions.
- **No browser keys**: always instruct developers to keep API keys server-side or in trusted local clients.
