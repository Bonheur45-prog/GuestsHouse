import { expect, test, type Page } from '@playwright/test';
import { expectNoSidewaysScroll, login } from './helpers';

async function setRules(page: Page, rules: string, required: boolean) {
  await page.goto('/settings');
  const box = page.getByLabel('House rules', { exact: true });
  await box.fill(rules);
  const must = page.getByLabel('The guest must accept the house rules before getting the key');
  if (rules && (await must.isChecked()) !== required) await must.setChecked(required);
  const save = page.getByRole('button', { name: /^Save \d+ changes?$/ });
  if (await save.isVisible()) {
    await save.click();
    await expect(save).toHaveCount(0);
  }
}

test('guided check-in: guest, room, payment, then the house rules signed on the screen', async ({ page }) => {
  await login(page, 'demo@guestshouse.test');
  await setRules(page, 'No smoking in the rooms.\nQuiet after 22:00.', true);
  try {
    await page.goto('/frontdesk?new=walkin');
    const panel = page.getByRole('dialog', { name: 'Check in a guest' });
    await panel.getByLabel('Full name').fill(`Rules Guest ${Date.now()}`);
    await panel.getByLabel('ID number').fill(`E2E${Date.now()}`);
    await panel.getByRole('button', { name: 'Next: Room' }).click();
    // A step is checked before the next: no room chosen yet.
    await panel.getByRole('button', { name: 'Next: Payment' }).click();
    await expect(panel.getByText('Choose a room', { exact: true }).filter({ visible: true })).toBeVisible();
    await panel.getByLabel('Room').selectOption({ index: 1 });
    await panel.getByRole('button', { name: 'Next: Payment' }).click();
    await panel.getByRole('button', { name: 'Next: House rules' }).click();
    await expect(panel.getByText('No smoking in the rooms.')).toBeVisible();
    await expectNoSidewaysScroll(page);

    // Not signed yet: the check-in waits.
    await panel.getByRole('button', { name: /^Check in to room/ }).click();
    await expect(panel.getByText('Ask the guest to sign in the box')).toBeVisible();

    const pad = (await panel.getByRole('img', { name: 'Signature box' }).boundingBox())!;
    await page.mouse.move(pad.x + 30, pad.y + 100);
    await page.mouse.down();
    await page.mouse.move(pad.x + 120, pad.y + 60, { steps: 8 });
    await page.mouse.move(pad.x + 200, pad.y + 110, { steps: 8 });
    await page.mouse.up();
    await panel.getByRole('button', { name: /^Check in to room/ }).click();
    await expect(page.getByText(/checked in to room .* Signature kept with the stay\./)).toBeVisible();
    await expect(page.getByText('House rules accepted')).toBeVisible();
  } finally {
    await setRules(page, '', false);
  }
});
