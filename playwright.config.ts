import { defineConfig, devices } from '@playwright/test';

// Headless Chromium uses a software WebGPU adapter unless it gets the system graphics driver.
const chromiumArguments = ['--enable-unsafe-webgpu'];
if (process.platform === 'darwin') {
  chromiumArguments.push('--enable-gpu', '--use-angle=metal');
}

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: chromiumArguments,
        },
      },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @mattekit/web dev --host 127.0.0.1 --port 4173 --strictPort',
      url: 'http://127.0.0.1:4173',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm --filter @mattekit/web exec vite --config ../../vite.gpu-test.config.ts',
      url: 'http://127.0.0.1:4174/gpu-harness.html',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
