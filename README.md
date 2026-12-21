<div align="center">

# cc-replay

### Your coding agent's work, retold frame by frame.

**Turn Claude Code and Codex JSONL logs into a beautiful, searchable, private HTML replay.**

[**▶ Live demo**](https://byyuchun.github.io/cc-replay/) · [**Quick start**](#quick-start) · [**CLI options**](#cli) · [**Privacy**](#privacy-by-default)

[![CI](https://github.com/byyuchun/cc-replay/actions/workflows/ci.yml/badge.svg)](https://github.com/byyuchun/cc-replay/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-2dd4bf.svg)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-339933.svg)](#quick-start)
[![No uploads](https://img.shields.io/badge/data-never%20leaves%20your%20machine-64a8ff.svg)](#privacy-by-default)

<a href="https://byyuchun.github.io/cc-replay/">
  <img src="docs/screenshot.png" alt="cc-replay showing a synthetic webhook debugging session with a scrubber, file diff, token chart and cost estimate" width="100%">
</a>

<sub>The live demo is a fully synthetic debugging story. No real transcripts or credentials are included.</sub>

</div>

## Why cc-replay?

Raw agent transcripts are long, noisy JSONL. Sharing them usually means choosing between a wall of text and handing over your machine paths, tool output and secrets.

`cc-replay` turns that log into a **session flight recorder**:

- **Scrub the timeline** with playback, speed controls, arrow-key navigation and event permalinks.
- **Search everything** — prompts, reasoning, tool input, terminal output and diffs — then jump to the exact event.
- **Read the code changes** with old/new line numbers, terminal output and expandable tool arguments.
- **Understand the run** with prompt/tool/error counts, file activity, token composition and per-response usage.
- **Share one file** — CSS, JavaScript and transcript are embedded; there is no server, CDN, analytics or font request.
- **Clean it before it leaves your machine** — credentials and absolute paths are scrubbed by default, with custom patterns for project or customer names.

Claude Code and Codex records are normalized into the same replay format. Malformed JSONL lines become import warnings instead of failing the whole session.

## Quick start

Requires Node.js 20 or newer. From clone to an open replay is usually under a minute:

```bash
git clone https://github.com/byyuchun/cc-replay.git
cd cc-replay
npm ci
npm run build

# Try the included synthetic session first.
node dist/cli.js examples/webhook-debug.jsonl -o replay.html
open replay.html        # macOS; use xdg-open on Linux
```

Convert your own transcript:

```bash
node dist/cli.js session.jsonl -o replay.html
```

Or pipe JSONL through stdin:

```bash
cat session.jsonl | node dist/cli.js - -o replay.html
```

> **Before sharing:** generated HTML can still contain sensitive business context. Review it, and add `--redact-pattern` for internal names. `--no-redact` is only for private local copies.

## Live demo

The [GitHub Pages demo](https://byyuchun.github.io/cc-replay/) runs entirely in your browser. It includes the synthetic session above, plus **Open log** and drag-and-drop for local `.jsonl` files. You can configure additional redaction and download a fresh standalone HTML replay without uploading anything.

## CLI

```text
cc-replay <session.jsonl> [options]

-o, --output <file>          Output HTML path (default: replay.html)
    --source <auto|claude|codex>
                             Force transcript detection
    --no-redact              Disable secret/path scrubbing
    --redact-pattern <regex> Scrub additional text; repeatable
    --title <text>           Override the session title
    --pricing <file>         Add or override model prices
-h, --help                   Show help
-v, --version                Show version
```

### Custom redaction

```bash
node dist/cli.js session.jsonl \
  --redact-pattern 'acme-corp' \
  --redact-pattern 'customer-[a-z0-9]+' \
  -o replay.html
```

Patterns are JavaScript regular expressions applied case-insensitively to the complete normalized session, including tool arguments, results, diffs, titles and metadata. Invalid expressions fail the export rather than silently doing nothing.

### Custom pricing

Costs are **estimates, not invoices**, based on static public list prices per million tokens. Claude usage is deduplicated by message ID; Codex cumulative totals are counted once. Unknown models display `n/a` instead of a made-up number.

```json
{
  "my-model-prefix": {
    "input": 3,
    "output": 15,
    "cacheRead": 0.3,
    "cacheWrite": 3.75
  }
}
```

```bash
node dist/cli.js session.jsonl --pricing prices.json -o replay.html
```

## Privacy by default

The CLI and browser importer apply the same normalization and redaction pipeline. By default, cc-replay scrubs:

- GitHub, Anthropic/OpenAI-style, AWS, Slack, Google and JWT credentials
- bearer tokens, private keys and common password/API-key assignments
- Unix and Windows absolute paths outside the detected project
- the detected project root, replaced with `.` so paths such as `src/server.ts` remain useful

The HTML also sets a strict Content Security Policy with `connect-src 'none'`, safely escapes transcript JSON and Markdown, removes remote media, and opens external links with `noopener noreferrer`.

No regex filter can recognize every secret. Treat redaction as defense in depth and **inspect the exported file before publishing**. To keep raw paths for a private archive, explicitly use `--no-redact`.

## Supported session data

| Source | Recognized records |
| --- | --- |
| Claude Code | user prompts, assistant text/thinking, tool use/results, sidechains, per-message usage, branch/cwd metadata |
| Codex | response messages, reasoning summaries, function/custom/local-shell calls and outputs, cumulative token counts, session metadata |

File diffs are extracted from Edit, Write, MultiEdit, `apply_patch` and common Codex patch commands. Unsupported tool calls still appear with their name, arguments and output; they simply may not have a specialized diff view.

## Development

```bash
npm ci
npm run check        # strict TypeScript
npm test             # parser, redaction, search, rendering and CLI tests
npx playwright install chromium
npm run test:e2e     # real Chromium interaction and export tests
npm run demo:build   # regenerate docs/index.html from synthetic data
```

CI runs the typecheck, all unit/integration tests and Playwright on every pull request. The Pages site deploys from `docs/` after changes reach `main`.

**Use only synthetic or explicitly shareable fixtures.** Do not commit real `~/.claude`, `~/.codex`, credentials, customer data or proprietary source paths. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Project roadmap

- [x] Dual-format parser, usage accounting and CLI
- [x] Scrubbable player, full-text search and token insights
- [x] Custom redaction, browser import and standalone export
- [x] Synthetic Pages demo and visual documentation

Ideas for what comes next are tracked in [issues](https://github.com/byyuchun/cc-replay/issues).

## License

[MIT](LICENSE)
