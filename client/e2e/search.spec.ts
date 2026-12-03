import { expect, test } from '@playwright/test';
import { expectNoSidewaysScroll, login } from './helpers';

test('the search box finds a guest in house and opens their stay', async ({ page }) => {
  await login(page, 'reception@guestshouse.test');
  await page.getByRole('button', { name: 'Search' }).first().click();
  const box = page.getByRole('dialog', { name: 'Search' });
  await box.getByRole('combobox').fill('grace');
  await expect(box.getByRole('option', { name: /Grace Ingabire.*Room 102/ })).toBeVisible();
  await expectNoSidewaysScroll(page);
  await page.keyboard.press('Enter');
  await expect(box).toHaveCount(0);
  await expect(page).toHaveURL(/\/stays\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Grace Ingabire' })).toBeVisible();
  await expectNoSidewaysScroll(page);
  // The breadcrumb leads to the list of reservations, which opens a stay's page from its row.
  await page.getByRole('link', { name: 'Reservations' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Reservations' })).toBeVisible();
  await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'In house' }).click();
  await page.getByRole('row', { name: /Grace Ingabire/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Grace Ingabire' })).toBeVisible();
});

test('a housekeeper finds pages but no guests', async ({ page }) => {
  await login(page, 'housekeeping@guestshouse.test');
  await page.getByRole('button', { name: 'Search' }).first().click();
  const box = page.getByRole('dialog', { name: 'Search' });
  await box.getByRole('combobox').fill('grace');
  await expect(box.getByText('Nothing found for "grace".')).toBeVisible();
  await box.getByRole('combobox').fill('house');
  await expect(box.getByRole('option', { name: 'Housekeeping' })).toBeVisible();
});

test('full-screen views open for the people who use them, and lead back', async ({ page }) => {
  await login(page, 'housekeeping@guestshouse.test');
  await page.goto('/housekeeping');
  await page.getByRole('link', { name: 'Phone view' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /My rooms|Rooms to clean/ })).toBeVisible();
  await expect(page.getByText(/of \d+ rooms? ready/)).toBeVisible();
  await expectNoSidewaysScroll(page);
  // A housekeeper has no till: the address leads home instead.
  await page.goto('/screen/till');
  await expect(page).toHaveURL(/\/$/);
});
