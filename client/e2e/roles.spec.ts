import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, login, openScreen } from './helpers';

test.describe('each role starts on Today and sees only its own work', () => {
  test('owner: money, alerts and every screen', async ({ page }) => {
    await login(page, 'demo@guestshouse.test');
    await expect(page.getByText('Income this month')).toBeVisible();
    await expect(page.getByText('Today at a glance')).toBeVisible();
    await expectNoSidewaysScroll(page);
    for (const name of ['Front desk', 'Money', 'Settings', 'Rooms and prices', 'Guest register', 'Staff']) {
      await openScreen(page, name);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expectNoSidewaysScroll(page);
    }
  });

  test('receptionist: rooms but no money totals', async ({ page }) => {
    await login(page, 'reception@guestshouse.test');
    await expect(page.getByText('Today at a glance')).toBeVisible();
    await expect(page.getByText('Income this month')).toHaveCount(0);
    await openScreen(page, 'Front desk');
    for (const view of ['Guests', 'Groups', 'Company accounts']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await expectNoSidewaysScroll(page);
    }
    // The calendar has its own page, opened from the front desk.
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible();
    await expect(page.getByText(/\d+ free|Full/).first()).toBeVisible();
    await expectNoSidewaysScroll(page);
  });

  test('housekeeper: rooms to clean, no front desk', async ({ page }) => {
    await login(page, 'housekeeping@guestshouse.test');
    await expect(page.getByText(/rooms? to clean|Every room is clean/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Front desk', exact: true })).toHaveCount(0);
    await expect(page.getByText('Today at a glance')).toHaveCount(0);
  });

  test('kitchen: tickets waiting, no money', async ({ page }) => {
    await login(page, 'kitchen@guestshouse.test');
    await expect(page.getByText(/waiting to cook/)).toBeVisible();
    await expect(page.getByText('Income today')).toHaveCount(0);
  });
});

test('staff message reaches the owner', async ({ browser }) => {
  const text = `Water off until noon ${Date.now()}`;
  const desk = await browser.newPage();
  await login(desk, 'reception@guestshouse.test');
  await desk
    .getByRole('button', { name: /^Inbox/ })
    .first()
    .click();
  await desk.getByRole('button', { name: /^Messages/ }).click();
  await desk.getByText('all staff').first().click();
  await desk.getByRole('textbox', { name: 'Message' }).fill(text);
  await desk.keyboard.press('Enter');
  await expect(desk.getByText(text)).toBeVisible();

  const owner = await browser.newPage();
  await login(owner, 'demo@guestshouse.test');
  await owner
    .getByRole('button', { name: /^Inbox, \d+ unread/ })
    .first()
    .click();
  await owner.getByRole('button', { name: /^Messages/ }).click();
  await owner.getByText('all staff').first().click();
  await expect(owner.getByText(text)).toBeVisible();
});
