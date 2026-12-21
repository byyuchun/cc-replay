import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { parseJsonl } from './parser.js';
import { renderStandaloneHtml } from './render-node.js';
import { formatCost, formatDuration, formatTokens } from './format.js';
import type { AgentSource, PricingTable } from './types.js';

const VERSION = '0.1.0';

const HELP = `cc-replay — turn an agent session into a shareable, offline HTML replay.

Usage
  cc-replay <session.jsonl> [options]
  cat session.jsonl | cc-replay - -o replay.html

Options
  -o, --output <file>     Output HTML path (default: replay.html)
      --source <auto|claude|codex>
                          Force the transcript format
      --no-redact         Keep secrets and local paths (unsafe to share)
      --redact-pattern <regex>
                          Scrub additional text; repeat for multiple patterns
      --title <text>      Override the session title
      --pricing <file>    Merge custom model prices (USD / million tokens)
  -h, --help              Show this help
  -v, --version           Show the version

Examples
  cc-replay session.jsonl
  cc-replay codex.jsonl --source codex -o codex.html
  cc-replay session.jsonl --no-redact -o private-local.html

By default, credentials and absolute local paths are redacted. Project paths
are made relative when the transcript exposes its working directory.
`;

interface CliOptions {
  input: string;
  output: string;
  source: 'auto' | AgentSource;
  redact: boolean;
  redactPatterns: string[];
  title?: string;
  pricing?: PricingTable;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

async function parseArgs(argv: string[]): Promise<CliOptions> {
  const options: CliOptions = { input: '', output: 'replay.html', source: 'auto', redact: true, redactPatterns: [] };
  const positional: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} requires a value.`);
      index += 1;
      return value;
    };

    if (arg === '-h' || arg === '--help') {
      process.stdout.write(HELP);
      process.exit(0);
    }
    if (arg === '-v' || arg === '--version') {
      process.stdout.write(`${VERSION}\n`);
      process.exit(0);
    } else if (arg === '-o' || arg === '--output') {
      options.output = next();
    } else if (arg === '--source') {
      const value = next();
      if (value === 'claude' || value === 'claude-code') options.source = 'claude-code';
      else if (value === 'codex') options.source = 'codex';
      else if (value === 'auto') options.source = 'auto';
      else throw new Error(`Unknown source "${value}". Use auto, claude, or codex.`);
    } else if (arg === '--no-redact') {
      options.redact = false;
    } else if (arg === '--redact-pattern') {
      options.redactPatterns.push(next());
    } else if (arg === '--title') {
      options.title = next();
    } else if (arg === '--pricing') {
      const pricingPath = resolve(next());
      let parsed: unknown;
      try {
        parsed = JSON.parse(await readFile(pricingPath, 'utf8'));
      } catch (error) {
        throw new Error(`Could not read pricing file: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Pricing JSON must be an object mapping model prefixes to prices.');
      }
      const pricing: PricingTable = {};
      for (const [model, rawPrice] of Object.entries(parsed as Record<string, unknown>)) {
        const price = rawPrice as Record<string, unknown>;
        if (typeof price.input !== 'number' || typeof price.output !== 'number') {
          throw new Error(`Pricing for "${model}" needs numeric input and output values.`);
        }
        pricing[model] = {
          input: price.input,
          output: price.output,
          cacheRead: typeof price.cacheRead === 'number' ? price.cacheRead : undefined,
          cacheWrite: typeof price.cacheWrite === 'number' ? price.cacheWrite : undefined,
        };
      }
      options.pricing = pricing;
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new Error(`Unknown option "${arg}". Run cc-replay --help.`);
    } else {
      positional.push(arg);
    }
  }

  if (positional.length > 1) throw new Error('Only one session file can be converted at a time.');
  options.input = positional[0] ?? '-';
  return options;
}

async function main(): Promise<void> {
  const options = await parseArgs(process.argv.slice(2));
  if (options.input !== '-' && resolve(options.input) === resolve(options.output)) {
    throw new Error('Output path must differ from the input session; refusing to overwrite the transcript.');
  }

  const source = options.input === '-' ? await readStdin() : await readFile(options.input, 'utf8');
  const session = parseJsonl(source, {
    source: options.source,
    redact: options.redact,
    redactPatterns: options.redactPatterns,
    homeDir: homedir(),
    title: options.title,
    pricing: options.pricing,
  });
  const html = await renderStandaloneHtml(session);
  await writeFile(options.output, html, 'utf8');

  const { stats } = session;
  process.stdout.write(
    `✓ ${session.title}\n` +
    `  ${stats.events} events · ${stats.toolCalls} tool calls · ${formatTokens(stats.totalTokens)} tokens · ` +
    `${formatCost(stats.estimatedCostUsd, stats.costComplete)} · ${formatDuration(stats.durationMs)}\n` +
    `  ${options.output} (${formatTokens(Buffer.byteLength(html))}B, self-contained)\n`,
  );
  if (options.redact) {
    process.stdout.write(`  Privacy: ${session.redaction.replacements} secret/path values scrubbed.\n`);
  } else {
    process.stdout.write('  Warning: redaction disabled; do not share this HTML publicly.\n');
  }
  if (session.warnings.length) {
    process.stdout.write(`  ${session.warnings.length} import warning(s); use the in-app warnings panel to inspect.\n`);
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`cc-replay: ${message}\n`);
  process.stderr.write('Try cc-replay --help for usage.\n');
  process.exitCode = 1;
});
