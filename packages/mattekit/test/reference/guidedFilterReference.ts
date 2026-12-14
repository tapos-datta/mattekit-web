import type { RgbColor } from '../support/syntheticScenes.js';
import { referenceMorphologyExtreme } from './morphologyReference.js';

function boxSum(values: readonly number[], width: number, height: number, radius: number): number[] {
  const horizontal = new Array<number>(width * height).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0.0;
      const startX = Math.max(0, x - radius);
      const endX = Math.min(width - 1, x + radius);
      for (let sampleX = startX; sampleX <= endX; sampleX += 1) {
        sum += values[rowOffset + sampleX] ?? 0.0;
      }
      horizontal[rowOffset + x] = sum;
    }
  }

  const output = new Array<number>(width * height).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    const startY = Math.max(0, y - radius);
    const endY = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      let sum = 0.0;
      for (let sampleY = startY; sampleY <= endY; sampleY += 1) {
        sum += horizontal[sampleY * width + x] ?? 0.0;
      }
      output[y * width + x] = sum;
    }
  }
  return output;
}

/** Plain CPU color guided filter (He, Sun, Tang) with zero-padded windows and morphology clamping. */
export function referenceGuidedFilter(
  color: readonly RgbColor[],
  mask: readonly number[],
  width: number,
  height: number,
  radius: number,
  epsilon: number,
): number[] {
  const pixelCount = width * height;
  const channels: number[][] = Array.from({ length: 14 }, () => new Array<number>(pixelCount).fill(0.0));

  for (let i = 0; i < pixelCount; i += 1) {
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const p = Math.min(Math.max(mask[i] ?? 0.0, 0.0), 1.0);
    const values = [
      c[0], c[1], c[2], p,
      c[0] * c[0], c[0] * c[1], c[0] * c[2], c[1] * c[1],
      c[1] * c[2], c[2] * c[2], c[0] * p, c[1] * p,
      c[2] * p, 1.0,
    ];
    for (let ch = 0; ch < 14; ch += 1) {
      const target = channels[ch];
      if (target) {
        target[i] = values[ch] ?? 0.0;
      }
    }
  }

  const sums = channels.map((channel) => boxSum(channel, width, height, radius));
  const coefficients: number[][] = Array.from({ length: 4 }, () => new Array<number>(pixelCount).fill(0.0));

  for (let i = 0; i < pixelCount; i += 1) {
    const count = sums[13]?.[i] ?? 1.0;
    const meanR = (sums[0]?.[i] ?? 0.0) / count;
    const meanG = (sums[1]?.[i] ?? 0.0) / count;
    const meanB = (sums[2]?.[i] ?? 0.0) / count;
    const meanP = (sums[3]?.[i] ?? 0.0) / count;

    const rr = (sums[4]?.[i] ?? 0.0) / count - meanR * meanR + epsilon;
    const rg = (sums[5]?.[i] ?? 0.0) / count - meanR * meanG;
    const rb = (sums[6]?.[i] ?? 0.0) / count - meanR * meanB;
    const gg = (sums[7]?.[i] ?? 0.0) / count - meanG * meanG + epsilon;
    const gb = (sums[8]?.[i] ?? 0.0) / count - meanG * meanB;
    const bb = (sums[9]?.[i] ?? 0.0) / count - meanB * meanB + epsilon;

    const covR = (sums[10]?.[i] ?? 0.0) / count - meanR * meanP;
    const covG = (sums[11]?.[i] ?? 0.0) / count - meanG * meanP;
    const covB = (sums[12]?.[i] ?? 0.0) / count - meanB * meanP;

    const inv00 = gg * bb - gb * gb;
    const inv01 = rb * gb - rg * bb;
    const inv02 = rg * gb - rb * gg;
    const inv11 = rr * bb - rb * rb;
    const inv12 = rb * rg - rr * gb;
    const inv22 = rr * gg - rg * rg;
    const determinant = rr * inv00 + rg * inv01 + rb * inv02;

    const slopeR = (inv00 * covR + inv01 * covG + inv02 * covB) / determinant;
    const slopeG = (inv01 * covR + inv11 * covG + inv12 * covB) / determinant;
    const slopeB = (inv02 * covR + inv12 * covG + inv22 * covB) / determinant;

    const coeff0 = coefficients[0];
    const coeff1 = coefficients[1];
    const coeff2 = coefficients[2];
    const coeff3 = coefficients[3];
    if (coeff0 && coeff1 && coeff2 && coeff3) {
      coeff0[i] = slopeR;
      coeff1[i] = slopeG;
      coeff2[i] = slopeB;
      coeff3[i] = meanP - (slopeR * meanR + slopeG * meanG + slopeB * meanB);
    }
  }

  const coeffSums = coefficients.map((channel) => boxSum(channel, width, height, radius));
  const lowerLimit = referenceMorphologyExtreme(mask, width, height, radius, true);
  const upperLimit = referenceMorphologyExtreme(mask, width, height, radius, false);

  const output = new Array<number>(pixelCount).fill(0.0);
  for (let i = 0; i < pixelCount; i += 1) {
    const count = sums[13]?.[i] ?? 1.0;
    const slopeR = (coeffSums[0]?.[i] ?? 0.0) / count;
    const slopeG = (coeffSums[1]?.[i] ?? 0.0) / count;
    const slopeB = (coeffSums[2]?.[i] ?? 0.0) / count;
    const offset = (coeffSums[3]?.[i] ?? 0.0) / count;
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const linear = slopeR * c[0] + slopeG * c[1] + slopeB * c[2] + offset;
    const bounded = Math.min(Math.max(linear, lowerLimit[i] ?? 0.0), upperLimit[i] ?? 1.0);
    output[i] = Math.min(Math.max(bounded, 0.0), 1.0);
  }
  return output;
}
