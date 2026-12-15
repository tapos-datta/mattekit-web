import {
  MATTE_CONFIGURATION_PHOTO,
  MATTE_CONFIGURATION_VIDEO,
  MatteError,
  MatteProcessor,
  createMatteConfiguration,
  estimateRefinementBytes,
} from '../../src/index.js';
import type { MaskProvider, MatteConfigurationInput } from '../../src/index.js';
import type { GpuPixelFormat } from '../../src/engine/backend.js';
import { MaskPreparation } from '../../src/engine/maskPreparation.js';
import { MatteEngine } from '../../src/engine/matteEngine.js';
import { WebGpuBackend } from '../../src/engine/webgpu/webGpuBackend.js';
import { referenceBlurFusion } from '../reference/blurFusionReference.js';
import { referenceConsistentColors } from '../reference/consistentColorsReference.js';
import { referenceEdgeTint } from '../reference/edgeTintReference.js';
import { referenceGuidedFilter } from '../reference/guidedFilterReference.js';
import { referenceInwardFeather } from '../reference/inwardFeatherReference.js';
import {
  referenceMorphologyExtreme,
  referenceMorphologyShift,
} from '../reference/morphologyReference.js';
import { referenceTemporalSmooth } from '../reference/temporalSmoothingReference.js';
import {
  createSubjectWithStrands,
  encodeLinearRgbToSrgbRgba,
  encodeMaskToAlphaRgba,
  encodeMaskToGrayRgba,
  srgbByteToLinear,
} from '../support/syntheticScenes.js';
import type {
  BackgroundKind,
  RgbColor,
  RgbaColor,
  SyntheticScene,
} from '../support/syntheticScenes.js';
import {
  flipRows,
  fromWorkingColors,
  fromWorkingPixels,
  toWorkingColors,
} from '../support/workingSpace.js';

const LUMINANCE: RgbColor = [0.2289746, 0.6917385, 0.0792869];

function decodePremulImageDataToLinear(imageData: ImageData): RgbaColor[] {
  const result: RgbaColor[] = [];
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    const a = (data[i + 3] ?? 0) / 255.0;
    const r = srgbByteToLinear(data[i] ?? 0);
    const g = srgbByteToLinear(data[i + 1] ?? 0);
    const b = srgbByteToLinear(data[i + 2] ?? 0);
    result.push([r * a, g * a, b * a, a]);
  }
  return result;
}

function decodeStraightImageDataToLinearRgb(imageData: ImageData): RgbColor[] {
  const result: RgbColor[] = [];
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    result.push([
      srgbByteToLinear(data[i] ?? 0),
      srgbByteToLinear(data[i + 1] ?? 0),
      srgbByteToLinear(data[i + 2] ?? 0),
    ]);
  }
  return result;
}

function decodeMaskImageData(imageData: ImageData): number[] {
  const result: number[] = [];
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    result.push((data[i] ?? 0) / 255.0);
  }
  return result;
}

function alphaWeightedMaeOnSoftPixels(
  actual: readonly RgbaColor[],
  expected: readonly RgbaColor[],
): number {
  let errorSum = 0.0;
  let weightSum = 0.0;
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i];
    const e = expected[i];
    if (!a || !e) {
      continue;
    }
    const alpha = e[3];
    if (alpha > 0.05 && alpha < 0.95) {
      const dr = Math.abs(a[0] - e[0]);
      const dg = Math.abs(a[1] - e[1]);
      const db = Math.abs(a[2] - e[2]);
      errorSum += ((dr + dg + db) / 3.0) * alpha;
      weightSum += alpha;
    }
  }
  return weightSum > 0.0 ? errorSum / weightSum : 0.0;
}

function maxPixelErrorRgba(actual: readonly RgbaColor[], expected: readonly RgbaColor[]): number {
  let maxErr = 0.0;
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i];
    const e = expected[i];
    if (!a || !e) {
      continue;
    }
    maxErr = Math.max(
      maxErr,
      Math.abs(a[0] - e[0]),
      Math.abs(a[1] - e[1]),
      Math.abs(a[2] - e[2]),
      Math.abs(a[3] - e[3]),
    );
  }
  return maxErr;
}

function maxPixelErrorRgb(actual: readonly RgbColor[], expected: readonly RgbColor[]): number {
  let maxErr = 0.0;
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i];
    const e = expected[i];
    if (!a || !e) {
      continue;
    }
    maxErr = Math.max(
      maxErr,
      Math.abs(a[0] - e[0]),
      Math.abs(a[1] - e[1]),
      Math.abs(a[2] - e[2]),
    );
  }
  return maxErr;
}

function maxPixelErrorScalar(actual: readonly number[], expected: readonly number[]): number {
  let maxErr = 0.0;
  for (let i = 0; i < actual.length; i += 1) {
    maxErr = Math.max(maxErr, Math.abs((actual[i] ?? 0.0) - (expected[i] ?? 0.0)));
  }
  return maxErr;
}

function createDiskScene(
  subject: RgbColor,
  background: RgbColor,
  width: number,
  height: number,
  edgeWidth = 3.0,
): SyntheticScene {
  const foreground: RgbColor[] = [];
  const bg: RgbColor[] = [];
  const alpha: number[] = [];
  const composite: RgbColor[] = [];
  const radius = Math.min(width, height) * 0.3;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = x + 0.5 - width / 2.0;
      const dy = y + 0.5 - height / 2.0;
      const dist = Math.hypot(dx, dy);
      const a = Math.min(Math.max((radius - dist) / edgeWidth + 0.5, 0.0), 1.0);
      foreground.push(subject);
      bg.push(background);
      alpha.push(a);
      composite.push([
        a * subject[0] + (1.0 - a) * background[0],
        a * subject[1] + (1.0 - a) * background[1],
        a * subject[2] + (1.0 - a) * background[2],
      ]);
    }
  }
  return { width, height, foreground, background: bg, alpha, composite };
}

async function decodePngRawRgba(blob: Blob): Promise<Uint8Array> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let idat: Uint8Array = new Uint8Array(0);
  let offset = 8;
  while (offset < bytes.byteLength) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(
      bytes[offset + 4] ?? 0,
      bytes[offset + 5] ?? 0,
      bytes[offset + 6] ?? 0,
      bytes[offset + 7] ?? 0,
    );
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8, false);
      height = view.getUint32(offset + 12, false);
    } else if (type === 'IDAT') {
      idat = bytes.subarray(offset + 8, offset + 8 + length);
    }
    offset += 12 + length;
  }
  const inflate = new DecompressionStream('deflate');
  const writer = inflate.writable.getWriter();
  const payload = new Uint8Array(idat.byteLength);
  payload.set(idat);
  const writePromise = writer.write(payload).then(() => writer.close());
  const readPromise = new Response(inflate.readable).arrayBuffer();
  const [, rawBuf] = await Promise.all([writePromise, readPromise]);
  const raw = new Uint8Array(rawBuf);
  const stride = width * 4;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (1 + stride) + 1;
    rgba.set(raw.subarray(rowStart, rowStart + stride), y * stride);
  }
  return rgba;
}

async function runParityForScene(
  processor: MatteProcessor,
  width: number,
  height: number,
  backgroundKind: BackgroundKind,
): Promise<Record<string, number>> {
  const scene = createSubjectWithStrands(width, height, backgroundKind);
  const imageData = new ImageData(
    new Uint8ClampedArray(encodeLinearRgbToSrgbRgba(scene.composite, width, height)),
    width,
    height,
  );
  const maskData = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(scene.alpha, width, height)),
    width,
    height,
  );
  const quantizedLinear = decodeStraightImageDataToLinearRgb(imageData);
  const quantizedAlpha = decodeMaskImageData(maskData);
  const workingColors = toWorkingColors(quantizedLinear, width);
  const workingAlpha = flipRows(quantizedAlpha, width);

  // 1. Blur-Fusion (full scale)
  const bfResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      colorEstimation: { kind: 'blurFusion' },
      edgeTint: 0.0,
      largeBlurSize: { kind: 'pixels', pixels: 11 },
      smallBlurSize: 5,
    }),
  );
  const bfActual = decodePremulImageDataToLinear(await bfResult.toImageData());
  const bfExpected = fromWorkingPixels(
    referenceBlurFusion(workingColors, workingAlpha, width, height, 11, 5),
    width,
  );
  const blurFusionSoftMae = alphaWeightedMaeOnSoftPixels(bfActual, bfExpected);
  const blurFusionMaxErr = maxPixelErrorRgba(bfActual, bfExpected);
  bfResult.dispose();

  // 2. Consistent Colors (protectsSubject: true & false)
  const ccTrueResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      colorEstimation: { kind: 'consistent', protectsSubject: true },
      edgeTint: 0.0,
    }),
  );
  const ccTrueActual = decodePremulImageDataToLinear(await ccTrueResult.toImageData());
  const ccTrueExpected = fromWorkingPixels(
    referenceConsistentColors(workingColors, workingAlpha, width, height, true),
    width,
  );
  const consistentTrueMaxErr = maxPixelErrorRgba(ccTrueActual, ccTrueExpected);
  ccTrueResult.dispose();

  const ccFalseResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      colorEstimation: { kind: 'consistent', protectsSubject: false },
      edgeTint: 0.0,
    }),
  );
  const ccFalseActual = decodePremulImageDataToLinear(await ccFalseResult.toImageData());
  const ccFalseExpected = fromWorkingPixels(
    referenceConsistentColors(workingColors, workingAlpha, width, height, false),
    width,
  );
  const consistentFalseMaxErr = maxPixelErrorRgba(ccFalseActual, ccFalseExpected);
  ccFalseResult.dispose();

  // 3. Edge Tint (max pixel error on foreground)
  const etBaseResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      colorEstimation: { kind: 'consistent', protectsSubject: true },
      edgeTint: 0.0,
      outputsForeground: true,
    }),
  );
  const etBaseFg = await etBaseResult.toForegroundImageData();
  if (!etBaseFg) {
    throw new Error('Expected foreground ImageData for untinted baseline.');
  }
  const etBaseRgb = decodeStraightImageDataToLinearRgb(etBaseFg);
  etBaseResult.dispose();

  const etResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      colorEstimation: { kind: 'consistent', protectsSubject: true },
      edgeTint: 0.5,
      outputsForeground: true,
    }),
  );
  const etFgData = await etResult.toForegroundImageData();
  if (!etFgData) {
    throw new Error('Expected foreground ImageData for edge tint.');
  }
  const etActualRgb = decodeStraightImageDataToLinearRgb(etFgData);
  const etExpectedRgb = fromWorkingColors(
    referenceEdgeTint(
      toWorkingColors(etBaseRgb, width),
      workingColors,
      workingAlpha,
      width,
      height,
      0.5,
      2,
    ),
    width,
  );
  const edgeTintMaxErr = maxPixelErrorRgb(etActualRgb, etExpectedRgb);
  etResult.dispose();

  // 4. Guided Filter (max pixel error)
  const gfResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      maskRefinement: { kind: 'guidedFilter', radius: 3, epsilon: 0.0001 },
      edgeTint: 0.0,
    }),
  );
  const gfActualMask = decodeMaskImageData(await gfResult.toMaskImageData());
  const gfExpectedMask = flipRows(
    referenceGuidedFilter(workingColors, workingAlpha, width, height, 3, 0.0001),
    width,
  );
  const guidedFilterMaxErr = maxPixelErrorScalar(gfActualMask, gfExpectedMask);
  gfResult.dispose();

  // 5. Morphology edge shift (max pixel error)
  const morphResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      edge: { shift: -1.5 },
      edgeTint: 0.0,
    }),
  );
  const morphActualMask = decodeMaskImageData(await morphResult.toMaskImageData());
  const morphExpectedMask = referenceMorphologyShift(quantizedAlpha, width, height, -1.5);
  const morphologyMaxErr = maxPixelErrorScalar(morphActualMask, morphExpectedMask);
  morphResult.dispose();

  // 6. Inward feather output alpha unchanged
  const inwardResult = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration({
      edge: { inwardFeather: { kind: 'pixels', pixels: 4.0 } },
      edgeTint: 0.0,
    }),
  );
  const inwardOutputAlpha = decodeMaskImageData(await inwardResult.toMaskImageData());
  const inwardAlphaUnchangedMaxErr = maxPixelErrorScalar(inwardOutputAlpha, quantizedAlpha);
  inwardResult.dispose();

  return {
    blurFusionSoftMae,
    blurFusionMaxErr,
    consistentTrueMaxErr,
    consistentFalseMaxErr,
    edgeTintMaxErr,
    guidedFilterMaxErr,
    morphologyMaxErr,
    inwardAlphaUnchangedMaxErr,
  };
}

/** Compares the photo preset with the output of the Swift MatteKit 0.4.0 command-line tool. */
async function compareWithSwiftGolden(
  processor: MatteProcessor,
  size: string,
): Promise<{ maximumColorError: number; maximumAlphaError: number }> {
  const load = async (name: string): Promise<ImageData> => {
    const url = new URL(`../fixtures/${name}-${size}.png`, import.meta.url).href;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch ${name}-${size}.png: ${response.status}`);
    }
    const bitmap = await createImageBitmap(await response.blob());
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    if (!context) {
      throw new Error('Failed to create a 2D context.');
    }
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    return pixels;
  };
  const goldenCutout = await load('swift-golden');
  const goldenForeground = await load('swift-foreground');
  const result = await processor.refine(await load('scene'), await load('mask'), {
    outputsForeground: true,
  });
  const cutout = await result.toImageData();
  const foreground = await result.toForegroundImageData();
  result.dispose();
  if (!foreground) {
    throw new Error('Missing foreground');
  }

  // The foreground layer is opaque, so the 2D canvas that decodes it does not round its colors.
  let maximumColorError = 0.0;
  let maximumAlphaError = 0.0;
  for (let i = 0; i < cutout.data.length; i += 4) {
    maximumAlphaError = Math.max(
      maximumAlphaError,
      Math.abs((goldenCutout.data[i + 3] ?? 0) - (cutout.data[i + 3] ?? 0)) / 255.0,
    );
    for (let channel = 0; channel < 3; channel += 1) {
      maximumColorError = Math.max(
        maximumColorError,
        Math.abs(
          srgbByteToLinear(goldenForeground.data[i + channel] ?? 0) -
            srgbByteToLinear(foreground.data[i + channel] ?? 0),
        ),
      );
    }
  }
  return { maximumColorError, maximumAlphaError };
}

/** Refines a photo above 16.8 megapixels, where 16 bytes per pixel exceed the default WebGPU buffer limit. */
async function runLargePhotoTest(): Promise<{ size: number[]; alphaError: number }> {
  const width = 5120;
  const height = 3328;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  const mask = new OffscreenCanvas(64, 64);
  const maskContext = mask.getContext('2d');
  if (!context || !maskContext) {
    throw new Error('Failed to create a 2D context.');
  }
  context.fillStyle = 'rgb(180, 90, 40)';
  context.fillRect(0, 0, width, height);
  maskContext.fillStyle = 'rgb(128, 128, 128)';
  maskContext.fillRect(0, 0, 64, 64);

  const processor = await MatteProcessor.create({ maxMemoryBytes: null });
  const result = await processor.refine(canvas, mask, { edgeTint: 0.0 });
  const output = await result.toImageData();
  result.dispose();
  processor.dispose();
  let alphaError = 0;
  for (let i = 3; i < output.data.length; i += 4) {
    alphaError = Math.max(alphaError, Math.abs((output.data[i] ?? 0) - 128));
  }
  return { size: [output.width, output.height], alphaError };
}

async function runAllParityTests(): Promise<Record<string, unknown>> {
  if (typeof navigator === 'undefined' || !navigator.gpu) {
    throw new Error('navigator.gpu is unavailable in this browser context.');
  }
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) {
    throw new Error('WebGPU adapter request returned null.');
  }

  const processor = await MatteProcessor.create();

  // Even (64x64 greenScreen) and odd (97x61 smoothTexture) max-pixel-error parity
  const evenParity = await runParityForScene(processor, 64, 64, 'greenScreen');
  const oddParity = await runParityForScene(processor, 97, 61, 'smoothTexture');

  // Direct inward feather & temporal smoothing max-pixel-error checks
  const scene = createSubjectWithStrands(64, 64, 'greenScreen');
  const imageData = new ImageData(
    new Uint8ClampedArray(encodeLinearRgbToSrgbRgba(scene.composite, 64, 64)),
    64,
    64,
  );
  const maskData = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(scene.alpha, 64, 64)),
    64,
    64,
  );
  const quantizedAlpha = decodeMaskImageData(maskData);

  const directBackend = await WebGpuBackend.create();
  const directEngine = new MatteEngine(directBackend);
  const maskPrep = new MaskPreparation();
  const inwardRecorder = directBackend.beginCommands();
  const inwardBorrowed: ReturnType<typeof directBackend.checkOutTexture>[] = [];
  const inwardBorrow = (
    w: number,
    h: number,
    f: GpuPixelFormat,
  ) => {
    const t = directBackend.checkOutTexture(w, h, f);
    inwardBorrowed.push(t);
    return t;
  };
  const directImg = await directBackend.uploadLinearImage(
    imageData,
    'srgb',
    inwardRecorder,
    inwardBorrow,
  );
  const directRawMask = await directBackend.uploadRawMask(
    maskData,
    64,
    64,
    inwardRecorder,
    inwardBorrow,
  );
  const directChanMask = maskPrep.encodeChannel(
    directRawMask,
    'automatic',
    inwardRecorder,
    inwardBorrow,
  );
  const preparedInward = maskPrep.encode(
    directImg,
    directChanMask,
    createMatteConfiguration({ edge: { inwardFeather: { kind: 'pixels', pixels: 4.0 } } }),
    null,
    inwardRecorder,
    inwardBorrow,
  );
  const inwardColorsCopy = directBackend.createStandaloneTexture(64, 64, 'r32float');
  inwardRecorder.bilinearScale(preparedInward.colors, inwardColorsCopy);
  await directBackend.submitCommands(inwardRecorder);
  directBackend.checkInTextures(inwardBorrowed);
  const gpuInwardColors = decodeMaskImageData(
    await directBackend.readScalarMaskAsImageData(inwardColorsCopy),
  );
  inwardColorsCopy.destroy();
  const inwardFeatherMaxErr = maxPixelErrorScalar(
    gpuInwardColors,
    referenceInwardFeather(quantizedAlpha, 64, 64, 4.0),
  );

  // Temporal smoothing max-pixel-error check
  const frame2Alpha = quantizedAlpha.map((v, idx) =>
    idx % 2 === 0 ? Math.min(1.0, v + 0.05) : Math.max(0.0, v - 0.04),
  );
  const frame2MaskData = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(frame2Alpha, 64, 64)),
    64,
    64,
  );
  const quantizedFrame2 = decodeMaskImageData(frame2MaskData);
  const prevTex = directBackend.createStandaloneTexture(64, 64, 'r32float');
  const nextTex = directBackend.createStandaloneTexture(64, 64, 'r32float');
  const tRec1 = directBackend.beginCommands();
  const job1 = await directEngine.encodeRefinement(
    imageData,
    maskData,
    64,
    64,
    createMatteConfiguration({ edgeTint: 0.0 }),
    tRec1,
    { temporal: { previous: null, destination: prevTex, smoothing: 0.6 } },
  );
  await directBackend.submitCommands(tRec1);
  directBackend.checkInTextures(job1.borrowedTextures);
  job1.output.destroy();
  job1.mask.destroy();

  const tRec2 = directBackend.beginCommands();
  const job2 = await directEngine.encodeRefinement(
    imageData,
    frame2MaskData,
    64,
    64,
    createMatteConfiguration({ edgeTint: 0.0 }),
    tRec2,
    { temporal: { previous: prevTex, destination: nextTex, smoothing: 0.6 } },
  );
  await directBackend.submitCommands(tRec2);
  directBackend.checkInTextures(job2.borrowedTextures);
  const gpuTemporal = decodeMaskImageData(await directBackend.readScalarMaskAsImageData(nextTex));
  job2.output.destroy();
  job2.mask.destroy();
  prevTex.destroy();
  nextTex.destroy();
  directBackend.dispose();
  const temporalMaxErr = maxPixelErrorScalar(
    gpuTemporal,
    referenceTemporalSmooth([quantizedAlpha, quantizedFrame2], 0.6)[1] ?? [],
  );

  // Swift Behavior Tests
  // B1: tooWideMaskLosesGreenFringe
  const orangeDisk = createDiskScene([0.8, 0.35, 0.1], [0.05, 0.6, 0.1], 120, 96);
  const wideOrangeMask = referenceMorphologyExtreme(orangeDisk.alpha, 120, 96, 2, false);
  const orangeImg = new ImageData(
    new Uint8ClampedArray(encodeLinearRgbToSrgbRgba(orangeDisk.composite, 120, 96)),
    120,
    96,
  );
  const wideOrangeMaskImg = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(wideOrangeMask, 120, 96)),
    120,
    96,
  );
  const visibleBlend = orangeDisk.alpha
    .map((a, idx) => ((wideOrangeMask[idx] ?? 0) > 0.05 && a > 0.05 && a < 0.95 ? idx : -1))
    .filter((idx) => idx >= 0);

  const measureGreenExcess = async (edgeTint: number): Promise<number> => {
    const res = await processor.refine(
      orangeImg,
      wideOrangeMaskImg,
      createMatteConfiguration({ edgeTint, outputsForeground: true }),
    );
    const fg = await res.toForegroundImageData();
    res.dispose();
    if (!fg) {
      throw new Error('Missing foreground');
    }
    const rgb = decodeStraightImageDataToLinearRgb(fg);
    let total = 0.0;
    for (const idx of visibleBlend) {
      const p = rgb[idx] ?? [0.0, 0.0, 0.0];
      total += (wideOrangeMask[idx] ?? 0.0) * Math.max(p[1] - p[0], 0.0);
    }
    return total / visibleBlend.length;
  };
  const greenExcessOff = await measureGreenExcess(0.0);
  const greenExcessHalf = await measureGreenExcess(0.5);
  const greenExcessFull = await measureGreenExcess(1.0);

  // B2: lightBackgroundDoesNotBrightenDarkEdge
  const darkSubject: RgbColor = [0.08, 0.04, 0.02];
  const darkDisk = createDiskScene(darkSubject, [0.9, 0.9, 0.9], 120, 96);
  const wideDarkMask = referenceMorphologyExtreme(darkDisk.alpha, 120, 96, 2, false);
  const darkDiskImg = new ImageData(
    new Uint8ClampedArray(encodeLinearRgbToSrgbRgba(darkDisk.composite, 120, 96)),
    120,
    96,
  );
  const wideDarkMaskImg = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(wideDarkMask, 120, 96)),
    120,
    96,
  );
  const darkRes = await processor.refine(
    darkDiskImg,
    wideDarkMaskImg,
    createMatteConfiguration({ edgeTint: 1.0, outputsForeground: true }),
  );
  const darkFg = await darkRes.toForegroundImageData();
  darkRes.dispose();
  if (!darkFg) {
    throw new Error('Missing dark foreground');
  }
  const darkRgb = decodeStraightImageDataToLinearRgb(darkFg);
  const subjectLuminance =
    darkSubject[0] * LUMINANCE[0] + darkSubject[1] * LUMINANCE[1] + darkSubject[2] * LUMINANCE[2];
  let brightestDarkEdge = 0.0;
  for (let i = 0; i < darkDisk.alpha.length; i += 1) {
    if ((wideDarkMask[i] ?? 0) > 0.5 && (darkDisk.alpha[i] ?? 1) < 0.95) {
      const p = darkRgb[i] ?? [0.0, 0.0, 0.0];
      brightestDarkEdge = Math.max(
        brightestDarkEdge,
        p[0] * LUMINANCE[0] + p[1] * LUMINANCE[1] + p[2] * LUMINANCE[2],
      );
    }
  }

  // B3: thinMaskDoesNotOvershoot (consistent < 0.02 vs blurFusion > 0.05)
  const brownDisk = createDiskScene([0.45, 0.25, 0.12], [0.5, 0.5, 0.5], 120, 96, 6.0);
  const thinBrownMask = referenceMorphologyExtreme(brownDisk.alpha, 120, 96, 3, true);
  const brownImg = new ImageData(
    new Uint8ClampedArray(encodeLinearRgbToSrgbRgba(brownDisk.composite, 120, 96)),
    120,
    96,
  );
  const thinBrownMaskImg = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(thinBrownMask, 120, 96)),
    120,
    96,
  );
  const pureSubject = brownDisk.alpha
    .map((a, idx) => (a > 0.999 && (thinBrownMask[idx] ?? 0) > 0.05 && (thinBrownMask[idx] ?? 1) < 0.98 ? idx : -1))
    .filter((idx) => idx >= 0);
  const brownQuantized = decodeStraightImageDataToLinearRgb(brownImg);

  const measureThinOvershoot = async (kind: 'consistent' | 'blurFusion'): Promise<number> => {
    const res = await processor.refine(
      brownImg,
      thinBrownMaskImg,
      createMatteConfiguration({
        colorEstimation: kind === 'consistent' ? { kind: 'consistent', protectsSubject: true } : { kind: 'blurFusion' },
        edgeTint: 0.0,
        outputsForeground: true,
      }),
    );
    const fg = await res.toForegroundImageData();
    res.dispose();
    if (!fg) {
      throw new Error('Missing brown foreground');
    }
    const rgb = decodeStraightImageDataToLinearRgb(fg);
    let maxChange = 0.0;
    for (const idx of pureSubject) {
      const a = rgb[idx] ?? [0.0, 0.0, 0.0];
      const b = brownQuantized[idx] ?? [0.0, 0.0, 0.0];
      maxChange = Math.max(
        maxChange,
        Math.abs(a[0] - b[0]),
        Math.abs(a[1] - b[1]),
        Math.abs(a[2] - b[2]),
      );
    }
    return maxChange;
  };
  const thinConsistentMaxChange = await measureThinOvershoot('consistent');
  const thinBlurFusionMaxChange = await measureThinOvershoot('blurFusion');

  // Video preset half-resolution Blur-Fusion largePassScale: 0.5
  const videoBfRes = await processor.refine(
    imageData,
    maskData,
    createMatteConfiguration(
      { colorEstimation: { kind: 'blurFusion' }, edgeTint: 0.0 },
      MATTE_CONFIGURATION_VIDEO,
    ),
  );
  const videoBfImg = await videoBfRes.toImageData();
  videoBfRes.dispose();

  // Non-finite config values in browser
  const nonFiniteRes = await processor.refine(imageData, maskData, {
    edgeTint: Number.NaN,
    largePassScale: Number.POSITIVE_INFINITY,
    colorMaskExponent: Number.NEGATIVE_INFINITY,
    edge: { shift: Number.NaN, feather: Number.POSITIVE_INFINITY },
  });
  const nonFiniteImg = await nonFiniteRes.toImageData();
  nonFiniteRes.dispose();

  // Raw mask ingest via ImageBitmap (stored value 128 must stay ~128, not sRGB-decoded ~55)
  const flat128Mask = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(new Array<number>(32 * 32).fill(128 / 255), 32, 32)),
    32,
    32,
  );
  const flat128Bitmap = await createImageBitmap(flat128Mask, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  const flatImg32 = new ImageData(new Uint8ClampedArray(32 * 32 * 4).fill(200), 32, 32);
  const rawBitmapRes = await processor.refine(flatImg32, flat128Bitmap, { edgeTint: 0.0 });
  const rawBitmapMask = await rawBitmapRes.toMaskImageData();
  const rawBitmapMidPixel = rawBitmapMask.data[(16 * 32 + 16) * 4] ?? 0;
  rawBitmapRes.dispose();
  flat128Bitmap.close();

  // Display P3 round-trip
  const p3Img = new ImageData(
    new Uint8ClampedArray(encodeLinearRgbToSrgbRgba(scene.composite, 64, 64)),
    64,
    64,
    { colorSpace: 'display-p3' },
  );
  const p3Res = await processor.refine(p3Img, maskData);
  const p3Out = await p3Res.toImageData();
  const p3ResultColorSpace = p3Res.colorSpace;
  const p3OutputColorSpace = p3Out.colorSpace;
  p3Res.dispose();

  // Straight-alpha PNG low-alpha RGB survival test
  const premulRes = await processor.refine(imageData, maskData, { alphaFormat: 'premultiplied' });
  const straightExpectedData = await (async () => {
    const sRes = await processor.refine(imageData, maskData, { alphaFormat: 'straight' });
    const sImg = await sRes.toImageData();
    sRes.dispose();
    return sImg.data;
  })();
  const pngBlob = await premulRes.toPngBlob();
  const decodedPngRgba = await decodePngRawRgba(pngBlob);
  premulRes.dispose();
  let lowAlphaChecked = 0;
  let lowAlphaMaxRgbDiff = 0;
  for (let i = 0; i < straightExpectedData.length; i += 4) {
    const a = straightExpectedData[i + 3] ?? 0;
    if (a > 0 && a <= 25) {
      lowAlphaChecked += 1;
      lowAlphaMaxRgbDiff = Math.max(
        lowAlphaMaxRgbDiff,
        Math.abs((decodedPngRgba[i] ?? 0) - (straightExpectedData[i] ?? 0)),
        Math.abs((decodedPngRgba[i + 1] ?? 0) - (straightExpectedData[i + 1] ?? 0)),
        Math.abs((decodedPngRgba[i + 2] ?? 0) - (straightExpectedData[i + 2] ?? 0)),
      );
    }
  }

  // Memory guard test
  const tinyBudgetProcessor = await MatteProcessor.create({ maxMemoryBytes: 1024 });
  let insufficientMemoryCode: string | null = null;
  try {
    await tinyBudgetProcessor.refine(imageData, maskData);
  } catch (error) {
    if (error instanceof MatteError) {
      insufficientMemoryCode = error.code;
    }
  }
  tinyBudgetProcessor.dispose();

  // TexturePool reuse, eviction across sizes, and full GPU allocation stats
  const poolProcessor = await MatteProcessor.create();
  const r1 = await poolProcessor.refine(imageData, maskData, MATTE_CONFIGURATION_PHOTO);
  const statsAfterFirst = poolProcessor.gpuAllocationStats;
  const bytesAt64 = poolProcessor.pooledTextureBytes;
  r1.dispose();
  const r2 = await poolProcessor.refine(imageData, maskData, MATTE_CONFIGURATION_PHOTO);
  const statsAfterSecond = poolProcessor.gpuAllocationStats;
  r2.dispose();
  const r32 = await poolProcessor.refine(flatImg32, flat128Mask, MATTE_CONFIGURATION_PHOTO);
  r32.dispose();
  const bytesAfter32 = poolProcessor.pooledTextureBytes;
  poolProcessor.purgeCaches();
  const bytesAfterPurge = poolProcessor.pooledTextureBytes;

  // Mismatched mask dimensions, transparent mask, all-black & all-white masks
  const smallScene = createSubjectWithStrands(32, 32, 'greenScreen');
  const smallMaskData = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(smallScene.alpha, 32, 32)),
    32,
    32,
  );
  const mismatchResult = await poolProcessor.refine(imageData, smallMaskData);
  const mismatchImage = await mismatchResult.toImageData();
  mismatchResult.dispose();

  const alphaMaskData = new ImageData(
    new Uint8ClampedArray(encodeMaskToAlphaRgba(scene.alpha, 64, 64)),
    64,
    64,
  );
  const alphaAutoResult = await poolProcessor.refine(imageData, alphaMaskData, {
    maskChannel: 'automatic',
  });
  const alphaAutoMaxErr = maxPixelErrorScalar(
    decodeMaskImageData(await alphaAutoResult.toMaskImageData()),
    quantizedAlpha,
  );
  alphaAutoResult.dispose();

  const blackMask = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(new Array<number>(64 * 64).fill(0.0), 64, 64)),
    64,
    64,
  );
  const whiteMask = new ImageData(
    new Uint8ClampedArray(encodeMaskToGrayRgba(new Array<number>(64 * 64).fill(1.0), 64, 64)),
    64,
    64,
  );
  const blackRes = await poolProcessor.refine(imageData, blackMask);
  const blackOut = await blackRes.toImageData();
  blackRes.dispose();
  const whiteRes = await poolProcessor.refine(imageData, whiteMask);
  const whiteOut = await whiteRes.toImageData();
  whiteRes.dispose();

  // cutout() with provider.recommendedConfiguration
  const provider: MaskProvider = {
    recommendedConfiguration: createMatteConfiguration({ outputsForeground: true }),
    async mask() {
      return maskData;
    },
  };
  const cutoutRes = await poolProcessor.cutout(imageData, provider);
  const cutoutHasForeground = (await cutoutRes.toForegroundImageData()) !== null;
  cutoutRes.dispose();

  // FIFO serial concurrency & mid-queue AbortSignal cancellation
  const completionOrder: number[] = [];
  const abortController = new AbortController();
  const p1 = poolProcessor.refine(imageData, maskData).then((res) => {
    completionOrder.push(1);
    res.dispose();
  });
  const p2 = poolProcessor
    .refine(imageData, maskData, MATTE_CONFIGURATION_PHOTO, { signal: abortController.signal })
    .then(
      (res) => {
        completionOrder.push(2);
        res.dispose();
      },
      (err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          completionOrder.push(-2);
          return;
        }
        throw err;
      },
    );
  abortController.abort();
  const p3 = poolProcessor.refine(imageData, maskData).then((res) => {
    completionOrder.push(3);
    res.dispose();
  });
  await Promise.all([p1, p2, p3]);
  const peakConcurrent = poolProcessor.peakConcurrentRefinements;

  // Result created before processor.dispose() throws MatteError('disposed') when read after dispose
  const danglingRes = await poolProcessor.refine(imageData, maskData);
  poolProcessor.dispose();
  let disposedProcessorCode: string | null = null;
  try {
    await poolProcessor.refine(imageData, maskData);
  } catch (error) {
    if (error instanceof MatteError) {
      disposedProcessorCode = error.code;
    }
  }
  let disposedResultCode: string | null = null;
  try {
    await danglingRes.toImageData();
  } catch (error) {
    if (error instanceof MatteError) {
      disposedResultCode = error.code;
    }
  }
  danglingRes.dispose();

  const goldenEven = await compareWithSwiftGolden(processor, '64x64');
  const goldenOdd = await compareWithSwiftGolden(processor, '149x97');

  // The memory estimate must cover the real textures and stay close to them.
  const estimateRatios: Record<string, number> = {};
  const memoryCases: Record<string, MatteConfigurationInput> = {
    photo: {},
    blurFusion: { colorEstimation: { kind: 'blurFusion' } },
    reducedBlurFusion: { colorEstimation: { kind: 'blurFusion' }, largePassScale: 0.5 },
    allMaskStages: {
      maskRefinement: { kind: 'guidedFilter', radius: null, epsilon: 0.0001 },
      edge: { shift: -1.5, feather: 2.0, inwardFeather: { kind: 'automatic' } },
      outputsForeground: true,
    },
  };
  const memoryWidth = 1800;
  const memoryHeight = 1200;
  const memoryImage = new ImageData(memoryWidth, memoryHeight);
  const memoryMask = new ImageData(
    new Uint8ClampedArray(memoryWidth * memoryHeight * 4).fill(255),
    memoryWidth,
    memoryHeight,
  );
  for (const [name, input] of Object.entries(memoryCases)) {
    const configuration = createMatteConfiguration(input);
    (await processor.refine(memoryImage, memoryMask, configuration)).dispose();
    const resultBytesPerPixel = configuration.outputsForeground ? 28 : 20;
    const usedBytes =
      processor.pooledTextureBytes + memoryWidth * memoryHeight * resultBytesPerPixel;
    estimateRatios[name] =
      estimateRefinementBytes(memoryWidth, memoryHeight, configuration) / usedBytes;
  }
  processor.purgeCaches();

  // A default device limits buffers to 256 MB, so a texture above that must fail before any GPU work.
  const defaultDevice = await adapter.requestDevice();
  const limitedProcessor = await MatteProcessor.create({ device: defaultDevice });
  let oversizedCode: string | null = null;
  const oversized = new OffscreenCanvas(8192, 8192);
  oversized.getContext('2d');
  if (8192 * 8192 * 8 > defaultDevice.limits.maxBufferSize) {
    try {
      await limitedProcessor.refine(oversized, flat128Mask);
    } catch (error) {
      oversizedCode = error instanceof MatteError ? error.code : String(error);
    }
  }
  const afterOversized = await limitedProcessor.refine(imageData, maskData);
  afterOversized.dispose();
  limitedProcessor.dispose();
  defaultDevice.destroy();

  processor.dispose();

  return {
    evenParity,
    oddParity,
    inwardFeatherMaxErr,
    temporalMaxErr,
    adapterName: `${adapter.info.vendor} ${adapter.info.architecture}`,
    goldenEven,
    goldenOdd,
    estimateRatios,
    oversizedCode,
    greenExcessOff,
    greenExcessHalf,
    greenExcessFull,
    subjectLuminance,
    brightestDarkEdge,
    thinConsistentMaxChange,
    thinBlurFusionMaxChange,
    videoBfSize: [videoBfImg.width, videoBfImg.height],
    nonFiniteSize: [nonFiniteImg.width, nonFiniteImg.height],
    rawBitmapMidPixel,
    p3ResultColorSpace,
    p3OutputColorSpace,
    lowAlphaChecked,
    lowAlphaMaxRgbDiff,
    pngMime: pngBlob.type,
    insufficientMemoryCode,
    statsAfterFirst,
    statsAfterSecond,
    bytesAt64,
    bytesAfter32,
    bytesAfterPurge,
    mismatchSize: [mismatchImage.width, mismatchImage.height],
    alphaAutoMaxErr,
    blackMaxAlpha: Math.max(...decodeMaskImageData(blackOut).map((_, i) => blackOut.data[i * 4 + 3] ?? 0)),
    whiteMinAlpha: Math.min(...decodeMaskImageData(whiteOut).map((_, i) => whiteOut.data[i * 4 + 3] ?? 255)),
    cutoutHasForeground,
    completionOrder,
    peakConcurrent,
    disposedProcessorCode,
    disposedResultCode,
  };
}

declare global {
  interface Window {
    __runMattekitGpuParity?: () => Promise<Record<string, unknown>>;
    __runMattekitLargePhoto?: typeof runLargePhotoTest;
  }
}

window.__runMattekitGpuParity = runAllParityTests;
window.__runMattekitLargePhoto = runLargePhotoTest;
