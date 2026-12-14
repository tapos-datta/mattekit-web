import { expect, test } from '@playwright/test';

test('loads MatteKit Web and reports browser runtime capabilities', async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error);
  });

  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'MatteKit Web' })).toBeVisible();
  await expect(page.getByTestId('mattekit-version')).toHaveText('mattekit v0.1.0');
  await expect(page.locator('[data-capability="webassembly"]')).toHaveAttribute(
    'data-available',
    'true',
  );
  await expect(page.locator('[data-capability="canvas-2d"]')).toHaveAttribute(
    'data-available',
    'true',
  );
  expect(pageErrors).toEqual([]);
});
