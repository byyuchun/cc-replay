import { chromium } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

await mkdir('docs', { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
await page.emulateMedia({ reducedMotion: 'reduce' });
await page.goto(`file://${resolve('docs/index.html')}`);
await page.waitForSelector('.event');
await page.locator('.file-row').first().click();
await page.waitForTimeout(500);
await page.evaluate(() => document.activeElement?.blur());
await page.screenshot({ path: 'docs/screenshot.png', fullPage: false });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
await browser.close();
if (errors.length || overflow) {
  throw new Error(`Demo capture failed: errors=${errors.join('; ')} overflow=${overflow}`);
}
console.log('Captured docs/screenshot.png');
