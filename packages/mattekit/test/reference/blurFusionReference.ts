import type { RgbColor, RgbaColor } from '../support/syntheticScenes.js';

const EPSILON = 1e-5;

function clamp01(value: number): number {
  return Math.min(Math.max(value, 0.0), 1.0);
}

function boxBlurRgba(
  pixels: readonly RgbaColor[],
  width: number,
  height: number,
  kernel: number,
): RgbaColor[] {
  const radius = Math.floor(kernel / 2);
  const horizontal: RgbaColor[] = new Array<RgbaColor>(width * height);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let r = 0.0;
      let g = 0.0;
      let b = 0.0;
      let a = 0.0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        const sampleX = x + offset;
        if (sampleX >= 0 && sampleX < width) {
          const p = pixels[rowOffset + sampleX];
          if (p) {
            r += p[0];
            g += p[1];
            b += p[2];
            a += p[3];
          }
        }
      }
      horizontal[rowOffset + x] = [r / kernel, g / kernel, b / kernel, a / kernel];
    }
  }

  const output: RgbaColor[] = new Array<RgbaColor>(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let r = 0.0;
      let g = 0.0;
      let b = 0.0;
      let a = 0.0;
      for (let offset = -radius; offset <= radius; offset += 1) {
        const sampleY = y + offset;
        if (sampleY >= 0 && sampleY < height) {
          const p = horizontal[sampleY * width + x];
          if (p) {
            r += p[0];
            g += p[1];
            b += p[2];
            a += p[3];
          }
        }
      }
      output[y * width + x] = [r / kernel, g / kernel, b / kernel, a / kernel];
    }
  }
  return output;
}

function fuse(
  color: RgbColor,
  alpha: number,
  blurredForeground: RgbaColor,
  blurredBackground: RgbaColor,
): { foreground: RgbColor; meanBackground: RgbColor } {
  const fgWeight = blurredForeground[3] + EPSILON;
  const bgWeight = blurredBackground[3] + EPSILON;
  const meanFg: RgbColor = [
    blurredForeground[0] / fgWeight,
    blurredForeground[1] / fgWeight,
    blurredForeground[2] / fgWeight,
  ];
  const meanBg: RgbColor = [
    blurredBackground[0] / bgWeight,
    blurredBackground[1] / bgWeight,
    blurredBackground[2] / bgWeight,
  ];
  const oneMinusAlpha = 1.0 - alpha;
  const foreground: RgbColor = [
    clamp01(meanFg[0] + alpha * (color[0] - alpha * meanFg[0] - oneMinusAlpha * meanBg[0])),
    clamp01(meanFg[1] + alpha * (color[1] - alpha * meanFg[1] - oneMinusAlpha * meanBg[1])),
    clamp01(meanFg[2] + alpha * (color[2] - alpha * meanFg[2] - oneMinusAlpha * meanBg[2])),
  ];
  return { foreground, meanBackground: meanBg };
}

/** Plain CPU two-pass Blur-Fusion returning premultiplied cutout `(F * alpha, alpha)`. */
export function referenceBlurFusion(
  color: readonly RgbColor[],
  maskAlpha: readonly number[],
  width: number,
  height: number,
  largeKernel: number,
  smallKernel: number,
  colorExponent = 1.0,
): RgbaColor[] {
  const pixelCount = width * height;
  const alpha = maskAlpha.map((value) => Math.pow(clamp01(value), colorExponent));
  const weightedFg: RgbaColor[] = new Array<RgbaColor>(pixelCount);
  const weightedBg: RgbaColor[] = new Array<RgbaColor>(pixelCount);

  for (let i = 0; i < pixelCount; i += 1) {
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const a = clamp01(alpha[i] ?? 0.0);
    const inv = 1.0 - a;
    weightedFg[i] = [c[0] * a, c[1] * a, c[2] * a, a];
    weightedBg[i] = [c[0] * inv, c[1] * inv, c[2] * inv, inv];
  }

  let blurredFg = boxBlurRgba(weightedFg, width, height, largeKernel);
  let blurredBg = boxBlurRgba(weightedBg, width, height, largeKernel);

  for (let i = 0; i < pixelCount; i += 1) {
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const a = clamp01(alpha[i] ?? 0.0);
    const inv = 1.0 - a;
    const { foreground, meanBackground } = fuse(
      c,
      a,
      blurredFg[i] ?? [0.0, 0.0, 0.0, 0.0],
      blurredBg[i] ?? [0.0, 0.0, 0.0, 0.0],
    );
    weightedFg[i] = [foreground[0] * a, foreground[1] * a, foreground[2] * a, a];
    weightedBg[i] = [
      meanBackground[0] * inv,
      meanBackground[1] * inv,
      meanBackground[2] * inv,
      inv,
    ];
  }

  blurredFg = boxBlurRgba(weightedFg, width, height, smallKernel);
  blurredBg = boxBlurRgba(weightedBg, width, height, smallKernel);

  const output: RgbaColor[] = new Array<RgbaColor>(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const a = clamp01(alpha[i] ?? 0.0);
    const { foreground } = fuse(
      c,
      a,
      blurredFg[i] ?? [0.0, 0.0, 0.0, 0.0],
      blurredBg[i] ?? [0.0, 0.0, 0.0, 0.0],
    );
    const outputAlpha = clamp01(maskAlpha[i] ?? 0.0);
    output[i] = [
      foreground[0] * outputAlpha,
      foreground[1] * outputAlpha,
      foreground[2] * outputAlpha,
      outputAlpha,
    ];
  }
  return output;
}
