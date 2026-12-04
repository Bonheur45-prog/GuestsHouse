import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'demo-password-1';

/** Logs in from the start page (with email, even on a shared device). */
export async function login(page: Page, email: string): Promise<void> {
  await page.goto('/');
  const withEmail = page.getByRole('button', { name: 'Log in with email and password' });
  await page.getByLabel('Email').or(withEmail).first().waitFor();
  if (await withEmail.isVisible()) await withEmail.click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/Good (morning|afternoon|evening)/);
}

/** No screen may scroll sideways. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(wide, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

/** Goes to a screen through the menu, whichever menu this width shows. */
export async function openScreen(page: Page, name: string): Promise<void> {
  const link = page.getByRole('link', { name, exact: true }).filter({ visible: true }).first();
  // Folded menu groups (Services, Business, Admin) open first.
  if (!(await link.isVisible())) {
    const folded = page.locator('nav[aria-label="Main"] button[aria-expanded="false"]').filter({ visible: true });
    for (let i = await folded.count(); i > 0; i--) await folded.first().click();
  }
  if (!(await link.isVisible())) {
    // On a phone: the side menu button, or "More" in a full bottom bar.
    const menu = page.getByRole('button', { name: 'Open the menu' });
    if (await menu.isVisible()) await menu.click();
    else await page.getByRole('button', { name: 'More', exact: true }).click();
    const folded = page.locator('nav[aria-label="Main"] button[aria-expanded="false"]').filter({ visible: true });
    await page.waitForTimeout(300);
    for (let i = await folded.count(); i > 0; i--) await folded.first().click();
  }
  await page.getByRole('link', { name, exact: true }).filter({ visible: true }).first().click();
}
