import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('RingPulse Core Flows (F01 - F04)', () => {
  test.beforeEach(async ({ page }) => {
    page.on('console', (msg) => {
      if (msg.type() === 'error') throw new Error(`Console error: ${msg.text()}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 500) throw new Error(`Server 5xx error ${res.status()} on ${res.url()}`);
    });
  });

  test('F01-H1 Pair AliExpress Smart Ring & Sync Nocturnal Batch', async ({ page }) => {
    await page.goto('/device/pair');
    await page.getByRole('button', { name: /scan for smart rings/i }).click();
    await page.getByRole('button', { name: /colmi r02/i }).click();
    await expect(page.getByText(/connected/i)).toBeVisible();
    await expect(page.getByText(/protocol: colmi_uart/i)).toBeVisible();

    const a11y = await new AxeBuilder({ page }).analyze();
    expect(a11y.violations).toEqual([]);
  });

  test('F02-H1 Morning Recovery Dashboard & Daily Journal', async ({ page }) => {
    await page.goto('/home');
    await expect(page.getByRole('heading', { name: /recovery/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /strain/i })).toBeVisible();
    await page.getByRole('button', { name: /complete journal/i }).click();
    await page.getByRole('button', { name: /magnesium: yes/i }).click();
    await page.getByRole('button', { name: /save journal/i }).click();
    await expect(page.getByText(/journal saved/i)).toBeVisible();
  });
});
