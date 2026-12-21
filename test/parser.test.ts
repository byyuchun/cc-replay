import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseJsonl } from '../src/parser.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

test('normalizes Claude Code messages, tool results, diffs and deduplicated usage', () => {
  const session = parseJsonl(fixture('claude-basic.jsonl'));
  assert.equal(session.source, 'claude-code');
  assert.equal(session.title, 'Add a /health endpoint to the synthetic orbit API and keep the change small.');
  assert.equal(session.events.length, 3);
  assert.equal(session.stats.prompts, 1);
  assert.equal(session.stats.toolCalls, 2);
  assert.equal(session.stats.toolErrors, 0);
  assert.equal(session.stats.inputTokens, 2000);
  assert.equal(session.stats.outputTokens, 600);
  assert.equal(session.stats.cacheReadTokens, 20000);
  assert.equal(session.stats.cacheWriteTokens, 500);
  assert.equal(session.stats.totalTokens, 23100);
  assert.ok(Math.abs(session.stats.estimatedCostUsd! - 0.022875) < 1e-9);
  assert.equal(session.stats.costComplete, true);
  assert.equal(session.stats.durationMs, 65000);

  const edit = session.events[2].tools[0];
  assert.equal(edit.name, 'Edit');
  assert.equal(edit.status, 'completed');
  assert.match(edit.output!, /updated successfully/);
  assert.equal(edit.diffs.length, 1);
  assert.equal(edit.diffs[0].path, './src/server.ts');
  assert.ok(edit.diffs[0].additions >= 3);
  assert.ok(edit.diffs[0].deletions >= 1);
  assert.match(session.events[1].thinking!, /inspect the server/);
  assert.match(session.events[2].text, /Added `GET \/health`/);
  assert.equal(session.files[0].path, './src/server.ts');
  assert.equal(session.gitBranch, 'feat/health-check');
  assert.equal(JSON.stringify(session).includes('/Users/alice'), false);
});

test('normalizes Codex response items and cumulative token_count only once', () => {
  const session = parseJsonl(fixture('codex-basic.jsonl'));
  assert.equal(session.source, 'codex');
  assert.equal(session.events.length, 2);
  assert.equal(session.events[0].actor, 'user');
  assert.match(session.events[1].thinking!, /clearer action/);
  assert.match(session.events[1].text, /Updated the empty state/);
  assert.equal(session.stats.toolCalls, 1);
  assert.equal(session.stats.inputTokens, 3000);
  assert.equal(session.stats.outputTokens, 700);
  assert.equal(session.stats.cacheReadTokens, 2000);
  assert.equal(session.stats.totalTokens, 5700);
  assert.ok(Math.abs(session.stats.estimatedCostUsd! - 0.011) < 1e-9);
  assert.equal(session.stats.durationMs, 16000);

  const tool = session.events[1].tools[0];
  assert.equal(tool.status, 'completed');
  assert.equal(tool.diffs.length, 1);
  assert.equal(tool.diffs[0].path, 'src/empty-state.tsx');
  assert.equal(tool.diffs[0].additions, 4);
  assert.equal(tool.diffs[0].deletions, 1);
  assert.equal(session.files[0].additions, 4);
  assert.equal(session.files[0].deletions, 1);
  assert.equal(JSON.stringify(session).includes('/home/sam'), false);
});

test('keeps unredacted paths only when explicitly opted out', () => {
  const redacted = parseJsonl(fixture('claude-basic.jsonl'), { redact: true });
  assert.equal(redacted.redaction.enabled, true);
  assert.ok(redacted.redaction.replacements > 0);

  const raw = parseJsonl(fixture('claude-basic.jsonl'), { redact: false });
  assert.equal(raw.redaction.enabled, false);
  assert.equal(raw.redaction.replacements, 0);
  assert.equal(raw.events[1].tools[0].diffs.length, 0);
  assert.equal(raw.events[1].tools[0].summary, '/Users/alice/dev/orbit-api/src/server.ts');
});

test('reports malformed lines without discarding valid records', () => {
  const session = parseJsonl(`${fixture('claude-basic.jsonl')}\n{not-json}\n[]\n`);
  assert.equal(session.events.length, 3);
  assert.equal(session.warnings.length, 2);
  assert.match(session.warnings[0], /Line 8/);
  assert.match(session.warnings[1], /non-object/);
});

test('does not invent prices for unknown models and supports overrides', () => {
  const input = fixture('claude-basic.jsonl').replaceAll('claude-sonnet-4-5-20250929', 'mystery-model-x');
  const unknown = parseJsonl(input);
  assert.equal(unknown.stats.estimatedCostUsd, null);
  assert.equal(unknown.stats.costComplete, false);

  const custom = parseJsonl(input, { pricing: { 'mystery-model': { input: 1, output: 2 } } });
  assert.ok(custom.stats.estimatedCostUsd! > 0);
  assert.equal(custom.stats.costComplete, true);
});

test('directory searches do not become file activity', () => {
  const record = {
    type: 'assistant',
    message: {
      id: 'msg_grep_test',
      model: 'claude-sonnet-4-5',
      content: [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'foo', path: '/Users/alice/dev/orbit-api/src' } }],
    },
    timestamp: '2026-11-02T10:00:00Z',
  };
  const session = parseJsonl(JSON.stringify(record));
  assert.deepEqual(session.files, []);
  assert.equal(session.stats.filesChanged, 0);
});

test('rejects empty and undetectable inputs with actionable errors', () => {
  assert.throws(() => parseJsonl(''), /No valid JSONL/);
  assert.throws(() => parseJsonl('{"hello":"world"}'), /Could not detect/);
  assert.equal(parseJsonl(fixture('codex-basic.jsonl'), { source: 'codex' }).source, 'codex');
});
