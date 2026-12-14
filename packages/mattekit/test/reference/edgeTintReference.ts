import type { RgbColor } from '../support/syntheticScenes.js';
import {
  FIT_HIGH,
  FIT_LOW,
  SEPARATION_HIGH,
  SEPARATION_LOW,
  SURE_SUBJECT,
  referencePullPushFill,
} from './consistentColorsReference.js';
import { referenceMorphologyExtreme } from './morphologyReference.js';
import { smoothstep } from './temporalSmoothingReference.js';

const LUMINANCE: RgbColor = [0.2289746, 0.6917385, 0.0792869];
const BRIGHTNESS_MARGIN = 6;

function luminance(color: RgbColor): number {
  return color[0] * LUMINANCE[0] + color[1] * LUMINANCE[1] + color[2] * LUMINANCE[2];
}

/** Plain CPU edge tint returning straight tinted linear RGB colors. */
export function referenceEdgeTint(
  estimatedColors: readonly RgbColor[],
  imageColor: readonly RgbColor[],
  maskAlpha: readonly number[],
  width: number,
  height: number,
  strength: number,
  band: number,
): RgbColor[] {
  const mask = maskAlpha.map((v) => Math.min(Math.max(v, 0.0), 1.0));
  const coreMask = referenceMorphologyExtreme(mask, width, height, band, true);
  const clearMask = referenceMorphologyExtreme(mask, width, height, band, false);
  const isCore = coreMask.map((v) => v >= SURE_SUBJECT);
  const fills = referencePullPushFill(imageColor, coreMask, clearMask, width, height);

  const pixelCount = width * height;
  const gate = new Array<number>(pixelCount).fill(1.0);
  for (let i = 0; i < pixelCount; i += 1) {
    const fill = fills[i];
    if (!fill || fill.subject[3] <= 0.0 || fill.background[3] <= 0.0) {
      gate[i] = 1.0;
      continue;
    }
    const coreColor: RgbColor = [fill.subject[0], fill.subject[1], fill.subject[2]];
    const clearColor: RgbColor = [fill.background[0], fill.background[1], fill.background[2]];
    const c = imageColor[i] ?? [0.0, 0.0, 0.0];
    const ax0 = coreColor[0] - clearColor[0];
    const ax1 = coreColor[1] - clearColor[1];
    const ax2 = coreColor[2] - clearColor[2];
    const axisLengthSq = ax0 * ax0 + ax1 * ax1 + ax2 * ax2;
    const safeAxisLength = Math.max(axisLengthSq, 1e-8);
    const coverage = Math.min(
      Math.max(
        ((c[0] - clearColor[0]) * ax0 + (c[1] - clearColor[1]) * ax1 + (c[2] - clearColor[2]) * ax2) /
          safeAxisLength,
        0.0,
      ),
      1.0,
    );
    const off0 = c[0] - (coverage * coreColor[0] + (1.0 - coverage) * clearColor[0]);
    const off1 = c[1] - (coverage * coreColor[1] + (1.0 - coverage) * clearColor[1]);
    const off2 = c[2] - (coverage * coreColor[2] + (1.0 - coverage) * clearColor[2]);
    const offSq = off0 * off0 + off1 * off1 + off2 * off2;
    const fit = 1.0 - smoothstep(FIT_LOW, FIT_HIGH, offSq / safeAxisLength);
    const separation = smoothstep(SEPARATION_LOW, SEPARATION_HIGH, axisLengthSq);
    gate[i] = 1.0 - separation * (1.0 - fit);
  }

  const clampedIndex = (x: number, y: number): number =>
    Math.min(Math.max(y, 0), height - 1) * width + Math.min(Math.max(x, 0), width - 1);

  const brightnessRadius = band + BRIGHTNESS_MARGIN;
  const coreLuminance = imageColor.map((c) => luminance(c));
  const brightest = new Array<number>(pixelCount).fill(Number.NEGATIVE_INFINITY);
  const blurredCore = new Array<number>(pixelCount).fill(0.0);
  const blurredGate = new Array<number>(pixelCount).fill(0.0);
  const bandArea = (2 * band + 1) * (2 * band + 1);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      let maxLum = Number.NEGATIVE_INFINITY;
      for (let dy = -brightnessRadius; dy <= brightnessRadius; dy += 1) {
        for (let dx = -brightnessRadius; dx <= brightnessRadius; dx += 1) {
          const sample = clampedIndex(x + dx, y + dy);
          if (isCore[sample]) {
            maxLum = Math.max(maxLum, coreLuminance[sample] ?? 0.0);
          }
        }
      }
      brightest[idx] = maxLum;

      let coreSum = 0.0;
      for (let dy = -band; dy <= band; dy += 1) {
        for (let dx = -band; dx <= band; dx += 1) {
          coreSum += isCore[clampedIndex(x + dx, y + dy)] ? 1.0 : 0.0;
        }
      }
      blurredCore[idx] = coreSum / bandArea;

      let gateSum = 0.0;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          gateSum += gate[clampedIndex(x + dx, y + dy)] ?? 0.0;
        }
      }
      blurredGate[idx] = gateSum / 25.0;
    }
  }

  const output: RgbColor[] = [...estimatedColors];
  for (let i = 0; i < pixelCount; i += 1) {
    const base = estimatedColors[i] ?? [0.0, 0.0, 0.0];
    const weight =
      strength *
      (1.0 - Math.min(Math.max(blurredCore[i] ?? 0.0, 0.0), 1.0)) *
      Math.min(Math.max(blurredGate[i] ?? 0.0, 0.0), 1.0);
    const fill = fills[i];
    if (!fill || weight <= 0.0 || fill.subject[3] <= 0.0) {
      continue;
    }
    const coreColor: RgbColor = [fill.subject[0], fill.subject[1], fill.subject[2]];
    const coreVal = luminance(coreColor);
    if (coreVal <= 1e-4) {
      continue;
    }
    let target = luminance(base);
    const bright = brightest[i] ?? Number.NEGATIVE_INFINITY;
    if (Number.isFinite(bright)) {
      target = Math.min(target, bright);
    }
    const ratio = target / coreVal;
    let r = coreColor[0] * ratio;
    let g = coreColor[1] * ratio;
    let b = coreColor[2] * ratio;
    const peak = Math.max(r, g, b);
    const limit = Math.max(1.0, base[0], base[1], base[2]);
    if (peak > limit) {
      const scale = limit / peak;
      r *= scale;
      g *= scale;
      b *= scale;
    }
    output[i] = [
      base[0] + (r - base[0]) * weight,
      base[1] + (g - base[1]) * weight,
      base[2] + (b - base[2]) * weight,
    ];
  }
  return output;
}
