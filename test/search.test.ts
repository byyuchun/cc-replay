import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseJsonl } from '../src/parser.ts';
import { searchEvents } from '../src/search.ts';

const session = parseJsonl(readFileSync(new URL('./fixtures/claude-basic.jsonl', import.meta.url), 'utf8'));

test('search covers prompts, reasoning, tool output, input and diff paths', () => {
  assert.equal(searchEvents(session.events, 'health')[0].eventIndex, 0);
  assert.match(searchEvents(session.events, 'inspect the server')[0].label, /Read/);
  assert.equal(searchEvents(session.events, 'updated successfully')[0].eventIndex, 2);
  assert.ok(searchEvents(session.events, 'createServer').some((hit) => hit.eventIndex === 2 && /Edit/.test(hit.label)));
  assert.equal(searchEvents(session.events, 'src/server.ts')[0].eventIndex, 1);
});

test('multiple terms use AND semantics and empty queries return no hits', () => {
  assert.equal(searchEvents(session.events, 'health npm')[0].eventIndex, 2);
  assert.deepEqual(searchEvents(session.events, 'health nonexistent-term'), []);
  assert.deepEqual(searchEvents(session.events, '   '), []);
});

test('search snippets are bounded and preserve surrounding context', () => {
  const hits = searchEvents(session.events, 'health');
  assert.ok(hits[0].snippet.length < 220);
  assert.match(hits[0].snippet, /health/);
});
