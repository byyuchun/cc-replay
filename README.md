# cc-replay

**Turn Claude Code and Codex session logs into beautiful, private, self-contained HTML replays.**

`cc-replay` normalizes prompts, reasoning, tool calls, terminal output and file diffs into one searchable timeline with playback, token/cost insights and deep links. The generated file has no server, no external assets and no tracking.

## Quick start

```bash
git clone https://github.com/byyuchun/cc-replay.git
cd cc-replay
npm ci
npm run build
node dist/cli.js path/to/session.jsonl -o replay.html
open replay.html
```

Claude Code transcripts are usually `.jsonl` files under your local projects directory. Codex sessions use the same JSONL container with a different record envelope. **Only share logs you are allowed to share.**

## Privacy by default

The CLI scrubs common API tokens, GitHub credentials, bearer tokens, passwords, private keys and absolute local paths before writing HTML. When a transcript contains its working directory, files inside that project become relative paths such as `src/server.ts`.

Use `--no-redact` only for a private local copy. For company names, customer names or internal hostnames, repeat `--redact-pattern` with a JavaScript regular expression:

```bash
node dist/cli.js session.jsonl \
  --redact-pattern 'acme-corp' \
  --redact-pattern 'customer-[a-z0-9]+'
```

The live browser demo can also open local JSONL files, apply additional terms and download a fresh standalone HTML file. Those imports stay in the browser tab.

Redaction is defense in depth, not a guarantee that every possible secret format is detected; review the output before publishing it.

## What gets measured

- Messages, prompts, tool calls and errors
- Added and deleted lines from Edit, Write, MultiEdit and Codex `apply_patch`
- Uncached input, output, cache-read and cache-write tokens
- Estimated cost from static public list prices

Costs are estimates, not invoices. Unknown models show `n/a`; supply custom rates with `--pricing prices.json`:

```json
{
  "my-model-prefix": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 }
}
```

Prices are USD per million tokens and are merged over the built-in table.

## CLI

```text
cc-replay <session.jsonl> [options]

-o, --output <file>     Output HTML path (default: replay.html)
    --source <auto|claude|codex>
                        Force transcript detection
    --no-redact         Disable secret/path scrubbing
    --redact-pattern <regex>
                        Scrub additional text; repeat for multiple patterns
    --title <text>      Override the session title
    --pricing <file>    Add or override model prices
-h, --help              Show help
```

Pass `-` as the input to read JSONL from stdin.

## Development

```bash
npm ci
npm run check
npm test
npm run build
```

All test fixtures are synthetic. Do not add real transcripts, credentials or local user data to the repository.

## License

MIT
