import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, login, openScreen } from './helpers';

test('owner orders from a supplier, receives it, and the supplier is owed', async ({ page }) => {
  await login(page, 'demo@guestshouse.test');
  await openScreen(page, 'Stock');
  await expect(page.getByText('All items')).toBeVisible();
  await page.getByRole('button', { name: /^Orders/ }).click();
  await page.getByRole('button', { name: 'New order' }).click();
  await page
    .getByLabel(/How much/)
    .first()
    .fill('2');
  await page
    .getByLabel(/Price of one/)
    .first()
    .fill('500');
  await page.getByRole('button', { name: /Place the order/ }).click();
  await expect(page.getByText('Order placed')).toBeVisible();

  const row = page.getByRole('row').filter({ hasText: 'Ordered' }).first();
  const reference = (await row.getByRole('cell').first().textContent())!.trim();
  await row.getByRole('button', { name: 'Receive' }).click();
  await page.getByRole('button', { name: /owed to the supplier/ }).click();
  await expect(page.getByText('Delivery recorded')).toBeVisible();
  const done = page.getByRole('row').filter({ hasText: reference });
  await expect(done.getByText('Received')).toBeVisible();
  await expect(done.getByText(/Owes RWF/)).toBeVisible();
  await expectNoSidewaysScroll(page);
});
