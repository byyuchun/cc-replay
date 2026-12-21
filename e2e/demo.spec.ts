import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';

test('committed Pages demo is clearly synthetic and fully interactive', async ({ page }) => {
  await page.goto(`file://${resolve('docs/index.html')}`);
  await expect(page.locator('.demo-badge')).toHaveText('Synthetic sample');
  await expect(page.locator('.event')).toHaveCount(7);
  await expect(page.locator('.file-row')).toHaveCount(2);
  await expect(page.locator('.tool-status.error')).toHaveCount(1);
  await expect(page.locator('.cost-value')).toHaveText('~$0.10');
  await page.getByRole('button', { name: /^Errors/ }).click();
  await expect(page.locator('.event:visible')).toHaveCount(1);
  await expect(page.locator('.tool-error')).toBeVisible();
});
