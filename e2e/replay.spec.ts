import { test, expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const output = resolve('.tmp/e2e-player.html');

test.beforeAll(async () => {
  await mkdir('.tmp', { recursive: true });
  await execFileAsync(process.execPath, [
    resolve('dist/cli.js'),
    resolve('test/fixtures/claude-basic.jsonl'),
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

test('mobile layout has no horizontal page overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.event')).toHaveCount(3);
  const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, width: window.innerWidth }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
  await page.locator('#timeline-range').fill('1');
  await expect(page.locator('.event.is-current')).toHaveAttribute('id', 'e2');
});
