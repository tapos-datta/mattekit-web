const repoRoot = new URL('.', import.meta.url).pathname;
const e2eRoot = new URL('./e2e', import.meta.url).pathname;
const gpuHarness = new URL('./packages/mattekit/test/browser/gpuHarness.ts', import.meta.url)
  .pathname;

export default {
  root: e2eRoot,
  resolve: {
    alias: {
      '@mattekit-gpu-harness': gpuHarness,
    },
  },
  server: {
    host: '127.0.0.1',
    port: 4174,
    strictPort: true,
    fs: {
      allow: [repoRoot],
    },
  },
};
