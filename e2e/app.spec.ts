import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../packages/mattekit/test/fixtures/${name}.png`, import.meta.url));

async function openWithImages(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('#photo').setInputFiles(fixture('scene-149x97'));
  await page.locator('#mask').setInputFiles(fixture('mask-149x97'));
  await expect(page.getByRole('status')).toContainText('149 × 97 px');
}

async function setSlider(page: Page, id: string, value: number): Promise<void> {
  await page.locator(`#${id}`).evaluate((input: HTMLInputElement, next) => {
    input.value = String(next);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

/** Color of the preview at a relative position. */
function previewPixel(page: Page, x: number, y: number): Promise<number[]> {
  return page.locator('.preview-canvas').evaluate(
    async (canvas: HTMLCanvasElement, position) => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const pixel = canvas
        .getContext('2d')
        ?.getImageData(canvas.width * position.x, canvas.height * position.y, 1, 1);
      return [...(pixel?.data ?? [])];
    },
    { x, y },
  );
}

test('refines an uploaded photo and downloads the same cutout as the Swift tool', async ({
  page,
}) => {
  const outsideRequests: string[] = [];
  const pageErrors: Error[] = [];
  page.on('request', (request) => {
    if (!/^(http:\/\/127\.0\.0\.1:4173\/|blob:|data:)/.test(request.url())) {
      outsideRequests.push(request.url());
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error));
  await openWithImages(page);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PNG' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('scene-149x97-cutout.png');

  const [actual, golden] = await Promise.all([
    readFile(await download.path(), 'base64'),
    readFile(fixture('swift-golden-149x97'), 'base64'),
  ]);
  const errors = await page.evaluate(
    async (files) => {
      const [first, second] = await Promise.all(
        files.map(async (base64) => {
          const response = await fetch(`data:image/png;base64,${base64}`);
          const bitmap = await createImageBitmap(await response.blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
          context?.drawImage(bitmap, 0, 0);
          return context?.getImageData(0, 0, bitmap.width, bitmap.height).data ?? [];
        }),
      );
      let alphaError = 0;
      let colorError = 0;
      for (let i = 0; i < (first?.length ?? 0); i += 4) {
        const alpha = first?.[i + 3] ?? 0;
        alphaError = Math.max(alphaError, Math.abs(alpha - (second?.[i + 3] ?? 0)));
        for (let channel = 0; channel < 3; channel += 1) {
          const difference = Math.abs((first?.[i + channel] ?? 0) - (second?.[i + channel] ?? 0));
          colorError = Math.max(colorError, (difference * alpha) / 255);
        }
      }
      return { count: first?.length, alphaError, colorError };
    },
    [actual, golden],
  );
  expect(errors.count).toBe(149 * 97 * 4);
  expect(errors.alphaError).toBe(0);
  expect(errors.colorError).toBeLessThanOrEqual(3);
  expect(outsideRequests).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('starts with a sample and replaces it with the files of the user', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('1600 × 1067 px');
  await expect(page.getByRole('radio', { name: 'Curls on a light wall' })).toBeChecked();

  await page.locator('#photo').setInputFiles(fixture('scene-149x97'));
  await expect(page.getByRole('status')).toHaveText('Add the mask of this photo.');
  await expect(page.getByRole('button', { name: 'Download PNG' })).toBeDisabled();
  await expect(page.locator('.sample input:checked')).toHaveCount(0);
  await page.locator('#mask').setInputFiles(fixture('mask-149x97'));
  await expect(page.getByRole('status')).toContainText('149 × 97 px');
});

test('links to the Swift package', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'iOS and macOS SDK' })).toHaveAttribute(
    'href',
    'https://github.com/tapos-datta/MatteKit',
  );
});

test('refines every sample, also with the keyboard', async ({ page }) => {
  await page.goto('/');
  const status = page.getByRole('status');
  await expect(status).toContainText('refined in');
  const samples = page.locator('.sample input');
  const count = await samples.count();
  expect(count).toBe(6);
  await samples.first().focus();
  for (let index = 1; index < count; index += 1) {
    await page.keyboard.press('ArrowRight');
    const id = await samples.nth(index).getAttribute('value');
    await expect(samples.nth(index)).toBeChecked();
    await expect(page.locator('.drop-zone-detail').first()).toHaveText(`${id}.jpg`);
    await expect(status).toContainText('refined in');
    await expect(status).not.toHaveAttribute('data-tone');
  }
});

test('explains a sample that cannot be loaded', async ({ page }) => {
  await page.route(/dog-on-grass\.jpg/, (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('refined in');
  await page.locator('.sample').last().click();
  await expect(page.getByRole('status')).toContainText('The sample could not be loaded');
  await expect(page.getByRole('radio', { name: 'Curls on a light wall' })).toBeChecked();
});

test('shows the original edge colors in the mask only view', async ({ page }) => {
  await openWithImages(page);
  await page.getByLabel('Background', { exact: true }).selectOption('color');
  await page.getByLabel('Background color').fill('#000000');
  await page.getByLabel('Compare').selectOption('maskOnly');
  await expect(page.locator('.preview-caption').first()).toHaveText('Mask only');

  const points = [0.3, 0.35, 0.4, 0.5, 0.6, 0.65, 0.7];
  const read = async (): Promise<number[][]> => {
    const pixels: number[][] = [];
    for (const x of points) {
      pixels.push(await previewPixel(page, x, 0.4));
    }
    return pixels;
  };
  await setSlider(page, 'split', 1);
  const maskOnly = await read();
  expect(await previewPixel(page, 0.5, 0.02)).toEqual([0, 0, 0, 255]);

  await page.getByLabel('Compare').selectOption('photo');
  const photo = await read();
  await page.getByLabel('with', { exact: true }).selectOption('mask');
  await setSlider(page, 'split', 0);
  const mask = await read();
  let softPixels = 0;
  points.forEach((_, index) => {
    const alpha = (mask[index]?.[0] ?? 0) / 255;
    softPixels += alpha > 0 && alpha < 1 ? 1 : 0;
    for (let channel = 0; channel < 3; channel += 1) {
      const expected = (photo[index]?.[channel] ?? 0) * alpha;
      expect(Math.abs((maskOnly[index]?.[channel] ?? 0) - expected)).toBeLessThanOrEqual(12);
    }
  });
  expect(softPixels).toBeGreaterThan(0);
});

test('changes the view, the background, and the settings', async ({ page }) => {
  await openWithImages(page);
  await setSlider(page, 'split', 0);

  await page.getByLabel('Background', { exact: true }).selectOption('color');
  await page.getByLabel('Background color').fill('#ff0000');
  // The stage is wider than the photo, so a point near the top center is background.
  expect(await previewPixel(page, 0.5, 0.02)).toEqual([255, 0, 0, 255]);

  await page.getByLabel('with', { exact: true }).selectOption('mask');
  expect(await previewPixel(page, 0.5, 0.02)).toEqual([0, 0, 0, 255]);
  expect(await previewPixel(page, 0.5, 0.5)).toEqual([255, 255, 255, 255]);

  await page.getByLabel('with', { exact: true }).selectOption('foreground');
  await expect(page.getByRole('status')).toContainText('149 × 97 px');
  await expect.poll(() => previewPixel(page, 0.5, 0.5)).not.toEqual([255, 255, 255, 255]);

  await expect(page.getByLabel('Protect subject', { exact: true })).toBeVisible();
  await page.getByLabel('Color method', { exact: true }).selectOption('blurFusion');
  await expect(page.getByLabel('Protect subject', { exact: true })).toBeHidden();
  await page.getByText('Advanced').click();
  await expect(page.getByLabel('Color mask exponent', { exact: true })).toBeVisible();

  await setSlider(page, 'edge-shift', -4);
  await page.getByRole('button', { name: 'Reset Edge shift' }).click();
  await expect(page.getByLabel('Edge shift', { exact: true })).toHaveValue('0');
});

test('enables the download again after a failed export', async ({ page }) => {
  await openWithImages(page);
  await page.evaluate(() => {
    const compress = window.CompressionStream;
    window.CompressionStream = new Proxy(compress, {
      construct: () => {
        window.CompressionStream = compress;
        throw new Error('Simulated encoder failure');
      },
    });
  });
  const button = page.getByRole('button', { name: 'Download PNG' });
  await button.click();
  await expect(page.getByRole('status')).toContainText('Simulated encoder failure');
  await expect(button).toBeEnabled();
  const download = page.waitForEvent('download');
  await button.click();
  await download;
});

test('explains a file that is not an image and keeps the finished cutout', async ({ page }) => {
  await openWithImages(page);
  await page
    .locator('#photo')
    .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('text') });
  await expect(page.getByRole('status')).toContainText('"notes.txt" is not an image');
  await expect(page.getByRole('button', { name: 'Download PNG' })).toBeEnabled();
});

test('keeps GPU memory flat during many changes', async ({ page }) => {
  await page.addInitScript(() => {
    const counter = { live: 0 };
    Object.assign(window, { textureCounter: counter });
    const createTexture = GPUDevice.prototype.createTexture;
    GPUDevice.prototype.createTexture = function (descriptor) {
      const texture = createTexture.call(this, descriptor);
      const destroy = texture.destroy.bind(texture);
      let isLive = true;
      counter.live += 1;
      texture.destroy = () => {
        if (isLive) {
          isLive = false;
          counter.live -= 1;
        }
        return destroy();
      };
      return texture;
    };
  });
  await openWithImages(page);
  const liveTextures = (): Promise<number> =>
    page.evaluate(
      () => (window as unknown as { textureCounter: { live: number } }).textureCounter.live,
    );
  const before = await liveTextures();
  expect(before).toBeGreaterThan(0);

  for (let step = 1; step <= 50; step += 1) {
    await setSlider(page, 'edge-tint', (step % 20) / 20 + 0.05);
    if (step % 5 === 0) {
      await expect(page.getByRole('status')).toContainText('refined in');
    }
  }
  await expect(page.getByRole('status')).toContainText('refined in');
  expect(await liveTextures()).toBe(before);
});

test('shows the missing capability when WebGPU is not available', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });
  });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'This browser cannot run MatteKit' }),
  ).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'WebGPU' })).toContainText(
    'Not available',
  );
});
