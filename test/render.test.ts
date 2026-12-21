import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseJsonl } from '../src/parser.ts';
import { replayDocument } from '../src/template.ts';

const fixture = readFileSync(new URL('./fixtures/claude-basic.jsonl', import.meta.url), 'utf8');

test('embeds session data and assets without remote runtime dependencies', () => {
  const session = parseJsonl(fixture);
  const html = replayDocument(session, { css: 'body { color: red; }', js: 'window.__test = true;' });
  assert.match(html, /<style id="replay-styles">body \{ color: red; \}<\/style>/);
  assert.match(html, /<script id="replay-app">window\.__test = true;<\/script>/);
  assert.match(html, /id="session-data" type="application\/json"/);
  assert.match(html, /connect-src 'none'/);
  assert.equal(html.includes('https://cdn'), false);
  assert.equal(html.includes('/Users/alice'), false);
});

test('escapes closing script and style sequences inside inline assets', () => {
  const session = parseJsonl(fixture);
  const html = replayDocument(session, {
    css: 'body { content: "</style><script>window.__css=1</script>"; }',
    js: 'const marker = "</script><script>window.__js=1</script>";',
  });
  assert.equal(html.includes('</script><script>window.__js=1'), false);
  assert.equal(html.includes('</style><script>window.__css=1'), false);
  assert.ok(html.includes('<\\/script>'));
});

test('escapes closing script tags and HTML in transcript data', () => {
  const attack = '</script><script>window.__pwned = true</script><img src=x onerror=alert(1)>';
  const record = {
    type: 'user',
    cwd: '/Users/alice/dev/orbit-api',
    message: { role: 'user', content: attack },
    timestamp: '2026-11-02T10:00:00Z',
  };
  const session = parseJsonl(JSON.stringify(record));
  const html = replayDocument(session, { css: '', js: '' });
  assert.equal(html.includes('</script><script>window.__pwned'), false);
  assert.equal(html.includes('<img src=x onerror=alert(1)>'), false);
  assert.ok(html.includes('\\u003c/script\\u003e'));
  assert.equal(session.title.includes('<img'), false);
});
