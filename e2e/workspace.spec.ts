import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function open(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('refined in');
}

const splitPosition = (page: Page): Promise<number> =>
  page
    .getByRole('slider', { name: 'Split position' })
    .evaluate((input: HTMLInputElement) => input.valueAsNumber);

test('starts with the cutout without and with MatteKit on a dark color', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('radio', { name: 'Mask only' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'MatteKit' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Dark' })).toBeChecked();
  await expect(page.locator('.preview-caption')).toHaveText(['Mask only', 'MatteKit']);
});

test('moves the split with the mouse and the keyboard', async ({ page }) => {
  await open(page);
  const handle = page.locator('.split-handle');
  const before = await handle.boundingBox();
  if (!before) {
    throw new Error('The split handle is not visible.');
  }
  const y = before.y + before.height / 2;
  await page.mouse.move(before.x + before.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 - 200, y, { steps: 4 });
  await page.mouse.up();
  const dragged = await splitPosition(page);
  expect(dragged).toBeLessThan(0.4);
  await expect
    .poll(async () => Math.round((await handle.boundingBox())?.x ?? 0))
    .toBeCloseTo(before.x - 200, -1);

  await page.getByRole('slider', { name: 'Split position' }).focus();
  await page.keyboard.press('ArrowRight');
  expect(await splitPosition(page)).toBeCloseTo(dragged + 0.01, 2);
});

test('zooms to the actual size and back', async ({ page }) => {
  await open(page);
  const zoomLevel = page.locator('.zoom-level');
  const fitted = (await zoomLevel.textContent()) ?? '';
  expect(Number.parseInt(fitted, 10)).toBeLessThan(100);
  await page.getByRole('button', { name: 'Actual size' }).click();
  await expect(zoomLevel).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoomLevel).toHaveText('150%');
  await page.getByRole('button', { name: 'Fit to window' }).click();
  await expect(zoomLevel).toHaveText(fitted);
});

test('opens the help of a setting with the mouse and the keyboard', async ({ page }) => {
  await open(page);
  const tip = page.getByRole('tooltip').filter({ hasText: 'Negative values shrink the cutout.' });
  const button = page.getByRole('button', { name: 'About Edge shift' });
  await button.hover();
  await expect(tip).toBeVisible();
  await page.mouse.move(700, 400);
  await expect(tip).toBeHidden();

  await page.getByLabel('Edge tint', { exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(page.getByLabel('Edge shift', { exact: true })).toHaveAccessibleDescription(
    'Negative values shrink the cutout.',
  );
});

test('resets all settings', async ({ page }) => {
  await open(page);
  const resetAll = page.getByRole('button', { name: 'Reset all' });
  await expect(resetAll).toBeHidden();
  await page.getByLabel('Edge tint', { exact: true }).fill('0.9');
  await page.getByText('Advanced refinement').click();
  await page.getByLabel('Inward feather', { exact: true }).selectOption('pixels');
  await page.getByLabel('Snap mask to photo edges', { exact: true }).check();
  await resetAll.click();
  await expect(resetAll).toBeHidden();
  await expect(page.getByLabel('Edge tint', { exact: true })).toHaveValue('0.5');
  await expect(page.getByLabel('Inward feather', { exact: true })).toHaveValue('off');
  await expect(page.getByLabel('Snap mask to photo edges', { exact: true })).not.toBeChecked();
  await expect(page.getByRole('status')).toContainText('refined in');
});

for (const [name, width, height] of [
  ['tablet', 820, 1100],
  ['phone', 390, 844],
] as const) {
  test(`keeps the canvas and opens the settings on a ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const toggle = page.getByRole('button', { name: 'Images and settings' });
    const edgeTint = page.getByLabel('Edge tint', { exact: true });
    await expect(edgeTint).toBeHidden();
    await expect(page.getByRole('button', { name: 'Download PNG' })).toBeInViewport();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await edgeTint.scrollIntoViewIfNeeded();
    await edgeTint.fill('0.9');
    await expect(page.getByRole('status')).toContainText('refined in');
    const stage = await page.locator('.preview-stage').boundingBox();
    const inspector = await page.locator('.inspector').boundingBox();
    if (!stage || !inspector) {
      throw new Error('The canvas or the inspector is not visible.');
    }
    expect(stage.height).toBeGreaterThan(200);
    const isBeside = inspector.x + inspector.width <= stage.x;
    const isBelow = stage.y + stage.height <= inspector.y;
    expect(isBeside || isBelow).toBe(true);
    await page.keyboard.press('Escape');
    await expect(edgeTint).toBeHidden();
    await expect(toggle).toBeFocused();
  });
}
