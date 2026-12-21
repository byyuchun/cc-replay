import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const cli = resolve('dist/cli.js');
const fixture = resolve('test/fixtures/claude-basic.jsonl');

async function tempDirectory(t: test.TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'cc-replay-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('CLI writes a standalone replay and a useful summary', async (t) => {
  const directory = await tempDirectory(t);
  const output = join(directory, 'replay.html');
  const { stdout, stderr } = await execFileAsync(process.execPath, [cli, fixture, '-o', output]);
  assert.equal(stderr, '');
  assert.match(stdout, /3 events · 2 tool calls/);
  assert.match(stdout, /23\.1k tokens/);
  assert.match(stdout, /secret\/path values scrubbed/);

  const html = await readFile(output, 'utf8');
  assert.match(html, /id="session-data"/);
  assert.match(html, /Added .*GET/);
  assert.equal(html.includes('/Users/alice'), false);
  assert.ok((await stat(output)).size > 50_000);
});

test('CLI supports unredacted output and stdin', async (t) => {
  const directory = await tempDirectory(t);
  const output = join(directory, 'raw.html');
  const input = await readFile(fixture);
  const child = spawn(process.execPath, [cli, '-', '--no-redact', '-o', output], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.end(input);
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const exitCode = await new Promise<number>((resolveExit) => child.on('close', resolveExit));
  assert.equal(exitCode, 0, stderr);
  assert.match(stderr, /^$/);
  const html = await readFile(output, 'utf8');
  assert.ok(html.includes('/Users/alice/dev/orbit-api'));
  const data = html.match(/<script id="session-data" type="application\/json">([\s\S]*?)<\/script>/)?.[1];
  const session = JSON.parse(data!);
  assert.equal(session.redaction.enabled, false);
});

test('CLI export scrubs credentials, paths and repeatable custom patterns', async (t) => {
  const directory = await tempDirectory(t);
  const input = join(directory, 'sensitive.jsonl');
  const output = join(directory, 'safe.html');
  const secret = ['ghp', 'f'.repeat(36)].join('_');
  const record = {
    type: 'user',
    cwd: '/Users/alice/dev/private-project',
    message: {
      role: 'user',
      content: `Ship project-nightjar for Acme Corp using ${secret} from /Users/alice/.config/token`,
    },
    timestamp: '2026-11-02T10:00:00Z',
  };
  await writeFile(input, JSON.stringify(record));
  await execFileAsync(process.execPath, [
    cli, input, '-o', output,
    '--redact-pattern', 'project-nightjar',
    '--redact-pattern', 'Acme Corp',
  ]);
  const html = await readFile(output, 'utf8');
  for (const value of [secret, 'project-nightjar', 'Acme Corp', '/Users/alice']) {
    assert.equal(html.includes(value), false, `export must not contain ${value}`);
  }
  assert.match(html, /\[redacted-custom\]/);
  assert.match(html, /\[redacted-github-token\]/);

  await assert.rejects(
    execFileAsync(process.execPath, [cli, input, '-o', output, '--redact-pattern', '[unterminated']),
    /Invalid --redact-pattern/,
  );
});

test('CLI validates arguments and refuses to overwrite its input', async (t) => {
  const directory = await tempDirectory(t);
  const inputCopy = join(directory, 'session.jsonl');
  await writeFile(inputCopy, await readFile(fixture));

  await assert.rejects(
    execFileAsync(process.execPath, [cli, inputCopy, '-o', inputCopy]),
    /refusing to overwrite/,
  );
  await assert.rejects(
    execFileAsync(process.execPath, [cli, fixture, '--source', 'nope']),
    /Unknown source/,
  );
  await assert.rejects(
    execFileAsync(process.execPath, [cli, join(directory, 'missing.jsonl')]),
    /ENOENT/,
  );
  const unchanged = await readFile(inputCopy, 'utf8');
  assert.match(unchanged, /synthetic-claude-session/);
});
