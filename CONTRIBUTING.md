# Contributing

Thanks for helping make agent sessions easier to inspect and share.

## Development setup

Use Node.js 20 or newer:

```bash
npm ci
npm run check
npm test
npx playwright install chromium
npm run test:e2e
```

Create a focused branch, add tests for behavior changes, and open a pull request that explains the user-visible change. CI must pass before merging.

## Synthetic data only

Never add real transcripts, credentials, customer data or proprietary source paths to fixtures, screenshots or issues. Build a minimal synthetic JSONL record instead. The files under `examples/` and `test/fixtures/` must remain clearly fictional.

## Changing the demo

After changing the player or its styles:

```bash
npm run build
npm run demo:build
```

Commit the regenerated `docs/index.html`. To refresh the README screenshot:

```bash
npm run demo:screenshot
```

## Privacy changes

Changes to redaction should include both a positive test (the secret is removed from the complete export) and a preservation test (useful relative paths or ordinary text survive). Avoid claiming that any pattern set provides exhaustive secret detection.

## Commit style

Use small, meaningful commits with imperative summaries. Do not include formatting-only or generated-noise commits.
