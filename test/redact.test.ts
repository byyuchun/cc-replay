import test from 'node:test';
import assert from 'node:assert/strict';
import { createRedactor } from '../src/redact.ts';
import { parseJsonl } from '../src/parser.ts';

test('scrubs common credential formats and sensitive assignments', () => {
  const redactor = createRedactor();
  const github = ['ghp', 'a'.repeat(36)].join('_');
  const anthropic = `sk-ant-api03-${'b'.repeat(48)}`;
  const aws = `AKIA${'C'.repeat(16)}`;
  const input = [
    `token=${github}`,
    `Authorization: Bearer ${anthropic}`,
    `aws=${aws}`,
    '{"password":"correct horse battery staple"}',
    'OPENAI_API_KEY = "not-a-real-key-but-private"',
  ].join('\n');
  const clean = redactor.scrub(input);
  for (const secret of [github, anthropic, aws, 'correct horse battery staple', 'not-a-real-key-but-private']) {
    assert.equal(clean.includes(secret), false);
  }
  assert.match(clean, /\[redacted-github-token\]/);
  assert.match(clean, /\[redacted-api-key\]/);
  assert.match(clean, /\[redacted-aws-key\]/);
  assert.ok(redactor.replacements >= 5);
});

test('removes local paths while preserving project-relative paths and URLs', () => {
  const redactor = createRedactor({
    projectRoots: ['/Users/alice/dev/orbit-api'],
    homeDir: '/Users/alice',
  });
  const clean = redactor.scrub([
    '/Users/alice/dev/orbit-api/src/server.ts',
    '/Users/alice/.ssh/id_ed25519',
    '/home/sam/private/notes.txt',
    '/workspace/secret/config.yml',
    'C:\\Users\\sam\\project\\secret.txt',
    'src/server.ts:42',
    'https://example.com/docs/getting-started',
  ].join('\n'));

  assert.match(clean, /\.\/src\/server\.ts/);
  assert.equal(clean.includes('/Users/alice'), false);
  assert.equal(clean.includes('/home/sam'), false);
  assert.equal(clean.includes('/workspace/secret'), false);
  assert.equal(clean.includes('C:\\Users\\sam'), false);
  assert.match(clean, /src\/server\.ts:42/);
  assert.match(clean, /https:\/\/example\.com\/docs\/getting-started/);
});

test('walks every normalized string, including tool output and object keys', () => {
  const secret = ['gho', 'd'.repeat(36)].join('_');
  const record = {
    type: 'assistant',
    message: {
      id: 'msg_secret_test',
      model: 'claude-sonnet-4-5',
      content: [
        { type: 'text', text: 'done' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: { command: `echo ${secret}` } },
      ],
    },
    timestamp: '2026-11-02T10:00:00Z',
  };
  const result = {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: secret }] },
    timestamp: '2026-11-02T10:00:01Z',
  };
  const session = parseJsonl([record, result].map((item) => JSON.stringify(item)).join('\n'));
  const serialized = JSON.stringify(session);
  assert.equal(serialized.includes(secret), false);
  assert.match(serialized, /redacted-github-token/);
});

test('custom patterns scrub project names and invalid expressions are rejected', () => {
  const redactor = createRedactor({ customPatterns: ['project-nightjar', 'Acme Corp'] });
  const clean = redactor.scrub('project-nightjar is built for Acme Corp and acme corp.');
  assert.equal(clean.includes('nightjar'), false);
  assert.equal(clean.includes('Acme'), false);
  assert.match(clean, /\[redacted-custom\]/);
  assert.throws(() => createRedactor({ customPatterns: ['[unterminated'] }).scrub('x'), /Invalid --redact-pattern/);
});

test('can be disabled without changing the normalized data', () => {
  const redactor = createRedactor({ enabled: false });
  assert.equal(redactor.scrub('/Users/alice/private.txt'), '/Users/alice/private.txt');
  assert.equal(redactor.replacements, 0);
});
