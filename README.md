# DimiLinks API Docs

Public Mintlify documentation site for [https://docs.dimilinks.com/](https://docs.dimilinks.com/).

## Structure

- `docs.json`: Mintlify site configuration, 4-tab navigation, theme colors, and redirects.
- `index.mdx`, `quickstart.mdx`, `guides/`, `integrations/`, `api-reference/`, `models/`: Simplified Chinese primary documentation.
- `en/`, `jp/`: Localized English and Japanese documentation.
- `api-reference/openapi.json`: OpenAPI 3.1 specification powering the interactive playground.
- `data/supported-models.json`: Verified production model and group snapshot.
- `scripts/verify-docs.mjs`: Structure, link, OpenAPI, and public-safety verification gate.
- `scripts/check-live-drift.mjs`: Read-only drift detector against live `/api/pricing` and `/api/status`.

## Local Preview

```bash
npm i -g mint
mint dev
```

## Verification

```bash
# Full validation across all languages
node scripts/verify-docs.mjs

# Chinese primary-source check only
node scripts/verify-docs.mjs --cn-only

# Live API drift check (read-only, no API key required)
node scripts/check-live-drift.mjs
```

## Git Hooks

Enable the repository pre-push hook once after cloning:

```bash
git config core.hooksPath .githooks
```
