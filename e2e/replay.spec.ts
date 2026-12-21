import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const fixture = resolve('test/fixtures/claude-basic.jsonl');
const codexFixture = resolve('test/fixtures/codex-basic.jsonl');
const output = resolve('.tmp/e2e-player.html');

test.beforeAll(async () => {
  await mkdir('.tmp', { recursive: true });
  await execFileAsync(process.execPath, [
    resolve('dist/cli.js'),
    fixture,
    '-o', output,
  ]);
});

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`file://${output}`);
  await expect(page.locator('.event')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('renders transcript, safe markdown, diff and session insights', async ({ page }) => {
  await expect(page.locator('h1')).toContainText('health endpoint');
  await expect(page.locator('.markdown code').filter({ hasText: 'GET /health' })).toBeVisible();
  await expect(page.locator('.file-diff')).toHaveCount(1);
  await expect(page.locator('.diff-add').first()).toBeVisible();
  await expect(page.locator('.diff-del')).toHaveCount(1);
  await expect(page.locator('.cost-value')).toHaveText('~$0.02');
  await expect(page.locator('.token-column')).toHaveCount(2);
  await expect(page.locator('.file-row')).toHaveCount(1);
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e1');
});

test('scrubber, next event and keyboard navigation stay in sync', async ({ page }) => {
  const range = page.getByRole('slider', { name: /Scrub through session events/ });
  await range.fill('2');
  await expect(page.locator('#event-position')).toHaveText('03');
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e3');
  await expect(range).toHaveValue('2');

  await page.locator('body').click({ position: { x: 500, y: 80 } });
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#event-position')).toHaveText('02');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#event-position')).toHaveText('03');

  await page.getByRole('button', { name: 'Jump to first event' }).click();
  await expect(page.locator('#event-position')).toHaveText('01');
});

test('playback advances and can be paused', async ({ page }) => {
  await page.getByRole('button', { name: 'Play replay' }).click();
  await expect(page.getByRole('button', { name: 'Pause replay' })).toBeVisible();
  await expect.poll(async () => page.locator('#timeline-range').inputValue()).not.toBe('0');
  await page.getByRole('button', { name: 'Pause replay' }).click();
  const value = await page.locator('#timeline-range').inputValue();
  await page.waitForTimeout(300);
  await expect(page.locator('#timeline-range')).toHaveValue(value);
});

test('search finds tool output and jumps to its event', async ({ page }) => {
  await page.keyboard.press('Control+k');
  const input = page.getByRole('searchbox', { name: 'Search prompts, tools and diffs' });
  await expect(input).toBeFocused();
  await input.fill('updated successfully');
  await expect(page.locator('.search-result')).toHaveCount(1);
  await expect(page.locator('.search-snippet')).toContainText('updated successfully');
  await input.press('Enter');
  await expect(page.locator('#search-results')).toBeHidden();
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e3');
  await expect(page.locator('#timeline-range')).toHaveValue('2');
});

test('event filters and empty state reset correctly', async ({ page }) => {
  await page.getByRole('button', { name: /^Tools/ }).click();
  await expect(page.locator('.event:visible')).toHaveCount(2);
  await page.getByRole('button', { name: /^Errors/ }).click();
  await expect(page.locator('.event:visible')).toHaveCount(0);
  await expect(page.locator('#filter-empty')).toBeVisible();
  await page.getByRole('button', { name: 'Show all events' }).click();
  await expect(page.locator('.event:visible')).toHaveCount(3);
});

test('file activity and token bars navigate to their source event', async ({ page }) => {
  await page.locator('.file-row').click();
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e3');
  await expect(page.locator('.file-diff')).toHaveClass(/diff-flash/);
  await page.locator('.token-column').first().click();
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e2');
});

test('theme toggle and shortcut dialog work', async ({ page }) => {
  await page.getByRole('button', { name: 'Toggle color theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
});

test('mobile layout stays within the viewport after search and at 320px', async ({ page }) => {
  await page.keyboard.press('Control+k');
  await page.locator('#search-input').fill('updated successfully');
  await page.locator('#search-input').press('Enter');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.event')).toHaveCount(3);
  let dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);

  await page.setViewportSize({ width: 320, height: 720 });
  dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
  await expect(page.getByRole('button', { name: 'Download standalone HTML' })).toBeVisible();
  await page.locator('#timeline-range').fill('1');
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e2');
});

test('imports Codex locally and replaces the current session', async ({ page }) => {
  await page.locator('#local-file').setInputFiles(codexFixture);
  await expect(page.locator('h1')).toContainText('Patch the empty state');
  await expect(page.locator('.source-badge')).toHaveText('Codex');
  await expect(page.locator('.event')).toHaveCount(2);
  await expect(page.locator('.file-diff')).toHaveCount(1);
  await expect(page.locator('#toast')).toContainText('imported');
});

test('custom browser redaction applies before display and export', async ({ page }) => {
  await page.getByRole('button', { name: 'Privacy and redaction settings' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('#custom-patterns').fill('orbit');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await page.locator('#local-file').setInputFiles(fixture);
  await expect(page.locator('h1')).toContainText('[redacted-custom]');
  const data = await page.locator('#session-data').textContent();
  expect(data).not.toContain('orbit');
  expect(data).not.toContain('/Users/alice');
});

test('invalid local logs show an actionable error without replacing the session', async ({ page }) => {
  await page.locator('#local-file').setInputFiles({
    name: 'broken.jsonl',
    mimeType: 'application/x-jsonlines',
    buffer: Buffer.from('not json\n'),
  });
  await expect(page.locator('#toast')).toContainText('No valid JSONL records');
  await expect(page.locator('.event')).toHaveCount(3);
});

test('exports a working standalone HTML replay', async ({ page }) => {
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download standalone HTML' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/health-endpoint.*\.html$/);
  const exportedPath = resolve('.tmp/exported-replay.html');
  await download.saveAs(exportedPath);

  const exported = await page.context().newPage();
  const errors: string[] = [];
  exported.on('pageerror', (error) => errors.push(error.message));
  await exported.goto(`file://${exportedPath}`);
  await expect(exported.locator('.event')).toHaveCount(3);
  await expect(exported.locator('.file-diff')).toHaveCount(1);
  await exported.getByRole('button', { name: 'Play replay' }).click();
  await expect(exported.locator('#timeline-range')).not.toHaveValue('0');
  expect(errors).toEqual([]);
  await exported.close();
});

test('sanitizes transcript HTML and makes no remote requests', async ({ page }) => {
  const attack = '</script><script>window.__pwned = true</script><img src="https://evil.example/track.png" onerror="window.__pwned = true"><a href="javascript:window.__pwned=true">click</a>';
  const malicious = {
    type: 'user',
    cwd: '/Users/alice/dev/orbit-api',
    message: { role: 'user', content: attack },
    timestamp: '2026-11-02T10:00:00Z',
  };
  const input = resolve('.tmp/xss-session.jsonl');
  const output = resolve('.tmp/xss-replay.html');
  await writeFile(input, JSON.stringify(malicious));
  await execFileAsync(process.execPath, [resolve('dist/cli.js'), input, '-o', output]);
  const remoteRequests: string[] = [];
  page.on('request', (request) => { if (/^https?:/.test(request.url())) remoteRequests.push(request.url()); });
  await page.goto(`file://${output}`);
  await expect(page.locator('.event')).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __pwned?: boolean }).__pwned)).toBeUndefined();
  await expect(page.locator('.message-body script, .message-body img')).toHaveCount(0);
  const href = await page.locator('.message-body a').getAttribute('href');
  expect(href ?? '').not.toMatch(/^\s*javascript/i);
  expect(remoteRequests).toEqual([]);
});
