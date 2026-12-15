import { expect, test } from '@playwright/test';

interface SceneParity {
  blurFusionSoftMae: number;
  blurFusionMaxErr: number;
  consistentTrueMaxErr: number;
  consistentFalseMaxErr: number;
  edgeTintMaxErr: number;
  guidedFilterMaxErr: number;
  morphologyMaxErr: number;
  inwardAlphaUnchangedMaxErr: number;
}

interface AllocationStats {
  pooledTextures: number;
  standaloneTextures: number;
  transientTextures: number;
  buffers: number;
  total: number;
}

interface GoldenComparison {
  maximumColorError: number;
  maximumAlphaError: number;
}

interface ParityReport {
  evenParity: SceneParity;
  oddParity: SceneParity;
  inwardFeatherMaxErr: number;
  temporalMaxErr: number;
  adapterName: string;
  goldenEven: GoldenComparison;
  goldenOdd: GoldenComparison;
  estimateRatios: Record<string, number>;
  oversizedCode: string | null;
  greenExcessOff: number;
  greenExcessHalf: number;
  greenExcessFull: number;
  subjectLuminance: number;
  brightestDarkEdge: number;
  thinConsistentMaxChange: number;
  thinBlurFusionMaxChange: number;
  videoBfSize: [number, number];
  nonFiniteSize: [number, number];
  rawBitmapMidPixel: number;
  p3ResultColorSpace: string;
  p3OutputColorSpace: string;
  lowAlphaChecked: number;
  lowAlphaMaxRgbDiff: number;
  pngMime: string;
  insufficientMemoryCode: string | null;
  statsAfterFirst: AllocationStats;
  statsAfterSecond: AllocationStats;
  bytesAt64: number;
  bytesAfter32: number;
  bytesAfterPurge: number;
  mismatchSize: [number, number];
  alphaAutoMaxErr: number;
  blackMaxAlpha: number;
  whiteMinAlpha: number;
  cutoutHasForeground: boolean;
  completionOrder: number[];
  peakConcurrent: number;
  disposedProcessorCode: string | null;
  disposedResultCode: string | null;
}

test('passes MatteKit 0.4.0 max-pixel parity, behavior tests, memory guard, P3, and PNG integrity in Chromium', async ({
  page,
}) => {
  const pageErrors: Error[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => {
    pageErrors.push(error);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
    }
  });

  await page.goto('http://127.0.0.1:4174/gpu-harness.html');
  await page.waitForFunction(() => typeof window.__runMattekitGpuParity === 'function');

  const report = (await page.evaluate(async () => {
    const runner = window.__runMattekitGpuParity;
    if (!runner) {
      throw new Error('GPU harness did not register __runMattekitGpuParity');
    }
    return runner();
  })) as ParityReport;

  console.log(`WebGPU adapter: ${report.adapterName}`);
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);

  // Max single-pixel error tolerances at both even (64x64) and odd (97x61) sizes
  for (const parity of [report.evenParity, report.oddParity]) {
    expect(parity.blurFusionSoftMae).toBeLessThan(0.01);
    expect(parity.blurFusionMaxErr).toBeLessThan(0.01);
    expect(parity.consistentTrueMaxErr).toBeLessThan(0.01);
    expect(parity.consistentFalseMaxErr).toBeLessThan(0.01);
    expect(parity.edgeTintMaxErr).toBeLessThan(0.01);
    expect(parity.guidedFilterMaxErr).toBeLessThan(0.01);
    expect(parity.morphologyMaxErr).toBeLessThan(0.005);
    expect(parity.inwardAlphaUnchangedMaxErr).toBeLessThan(0.005);
  }
  expect(report.inwardFeatherMaxErr).toBeLessThan(0.01);
  expect(report.temporalMaxErr).toBeLessThan(0.005);
  for (const golden of [report.goldenEven, report.goldenOdd]) {
    expect(golden.maximumColorError).toBeLessThan(0.01);
    expect(golden.maximumAlphaError).toBeLessThan(0.01);
  }
  for (const ratio of Object.values(report.estimateRatios)) {
    expect(ratio).toBeGreaterThanOrEqual(1.0);
    expect(ratio).toBeLessThan(1.1);
  }
  expect(report.oversizedCode).toBe('insufficientMemory');

  // Swift behavior tests
  expect(report.greenExcessOff).toBeGreaterThan(0.015);
  expect(report.greenExcessHalf).toBeLessThan(0.6 * report.greenExcessOff);
  expect(report.greenExcessFull).toBeLessThan(0.2 * report.greenExcessOff);
  expect(report.brightestDarkEdge).toBeLessThan(report.subjectLuminance + 0.02);
  expect(report.thinConsistentMaxChange).toBeLessThan(0.02);
  expect(report.thinBlurFusionMaxChange).toBeGreaterThan(0.05);

  // .video preset half-resolution pass & non-finite config values
  expect(report.videoBfSize).toEqual([64, 64]);
  expect(report.nonFiniteSize).toEqual([64, 64]);

  // Raw stored-value mask ingest via ImageBitmap (128 stays 128, not sRGB-decoded ~55)
  expect(Math.abs(report.rawBitmapMidPixel - 128)).toBeLessThanOrEqual(1);

  // Display P3 preservation
  expect(report.p3ResultColorSpace).toBe('display-p3');
  expect(report.p3OutputColorSpace).toBe('display-p3');

  // Straight-alpha PNG low-alpha RGB survival
  expect(report.pngMime).toBe('image/png');
  expect(report.lowAlphaChecked).toBeGreaterThan(0);
  expect(report.lowAlphaMaxRgbDiff).toBe(0);

  // Memory guard
  expect(report.insufficientMemoryCode).toBe('insufficientMemory');

  // Texture pool reuse, eviction on size change, and uniform buffer reuse (0 new buffers on 2nd refine)
  expect(report.statsAfterFirst.pooledTextures).toBeGreaterThan(0);
  expect(report.statsAfterSecond.pooledTextures).toBe(report.statsAfterFirst.pooledTextures);
  expect(report.statsAfterSecond.buffers).toBe(report.statsAfterFirst.buffers);
  expect(report.bytesAt64).toBeGreaterThan(0);
  expect(report.bytesAfter32).toBeLessThan(report.bytesAt64);
  expect(report.bytesAfterPurge).toBe(0);

  // Edge cases, concurrency, cancellation, and disposal
  expect(report.mismatchSize).toEqual([64, 64]);
  expect(report.alphaAutoMaxErr).toBeLessThan(0.01);
  expect(report.blackMaxAlpha).toBe(0);
  expect(report.whiteMinAlpha).toBe(255);
  expect(report.cutoutHasForeground).toBe(true);
  expect(report.peakConcurrent).toBe(1);
  expect(report.completionOrder).toEqual([-2, 1, 3]);
  expect(report.disposedProcessorCode).toBe('disposed');
  expect(report.disposedResultCode).toBe('disposed');
});

test('refines a photo above the default WebGPU buffer limit', async ({ page }) => {
  await page.goto('http://127.0.0.1:4174/gpu-harness.html');
  await page.waitForFunction(() => typeof window.__runMattekitLargePhoto === 'function');
  const report = await page.evaluate(() => window.__runMattekitLargePhoto?.());

  expect(report?.size).toEqual([5120, 3328]);
  expect(report?.alphaError).toBeLessThanOrEqual(1);
});
