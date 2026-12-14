import type { RgbColor, RgbaColor } from '../support/syntheticScenes.js';
import { referenceMorphologyExtreme } from './morphologyReference.js';
import { smoothstep } from './temporalSmoothingReference.js';

export const SURE_SUBJECT = 0.98;
export const SURE_BACKGROUND = 0.02;
export const SEPARATION_LOW = 0.002;
export const SEPARATION_HIGH = 0.02;
export const FIT_LOW = 0.1;
export const FIT_HIGH = 0.4;
const EPSILON = 1e-5;

interface PyramidLevel {
  readonly width: number;
  readonly height: number;
  readonly subject: RgbaColor[];
  readonly background: RgbaColor[];
}

function pullSum(sum: RgbaColor): RgbaColor {
  const weight = Math.min(sum[3], 1.0);
  const denom = Math.max(sum[3], EPSILON);
  return [(sum[0] / denom) * weight, (sum[1] / denom) * weight, (sum[2] / denom) * weight, weight];
}

function normalized(value: RgbaColor): RgbaColor {
  const denom = Math.max(value[3], EPSILON);
  return [value[0] / denom, value[1] / denom, value[2] / denom, value[3] > 0.0 ? 1.0 : 0.0];
}

function fillWith(seed: RgbaColor, coarse: RgbaColor): RgbaColor {
  const room = 1.0 - seed[3];
  return [
    seed[0] + room * coarse[0],
    seed[1] + room * coarse[1],
    seed[2] + room * coarse[2],
    seed[3] + room * coarse[3],
  ];
}

function sampleCoarse(
  values: readonly RgbaColor[],
  coarseWidth: number,
  coarseHeight: number,
  x: number,
  y: number,
  fineWidth: number,
  fineHeight: number,
): RgbaColor {
  const sampleX = Math.min(
    Math.max(((x + 0.5) * coarseWidth) / fineWidth - 0.5, 0.0),
    coarseWidth - 1,
  );
  const sampleY = Math.min(
    Math.max(((y + 0.5) * coarseHeight) / fineHeight - 0.5, 0.0),
    coarseHeight - 1,
  );
  const lowX = Math.floor(sampleX);
  const lowY = Math.floor(sampleY);
  const highX = Math.min(lowX + 1, coarseWidth - 1);
  const highY = Math.min(lowY + 1, coarseHeight - 1);
  const weightX = sampleX - lowX;
  const weightY = sampleY - lowY;

  const p00 = values[lowY * coarseWidth + lowX] ?? [0.0, 0.0, 0.0, 0.0];
  const p10 = values[lowY * coarseWidth + highX] ?? [0.0, 0.0, 0.0, 0.0];
  const p01 = values[highY * coarseWidth + lowX] ?? [0.0, 0.0, 0.0, 0.0];
  const p11 = values[highY * coarseWidth + highX] ?? [0.0, 0.0, 0.0, 0.0];

  const top0 = p00[0] + (p10[0] - p00[0]) * weightX;
  const top1 = p00[1] + (p10[1] - p00[1]) * weightX;
  const top2 = p00[2] + (p10[2] - p00[2]) * weightX;
  const top3 = p00[3] + (p10[3] - p00[3]) * weightX;

  const bot0 = p01[0] + (p11[0] - p01[0]) * weightX;
  const bot1 = p01[1] + (p11[1] - p01[1]) * weightX;
  const bot2 = p01[2] + (p11[2] - p01[2]) * weightX;
  const bot3 = p01[3] + (p11[3] - p01[3]) * weightX;

  return [
    top0 + (bot0 - top0) * weightY,
    top1 + (bot1 - top1) * weightY,
    top2 + (bot2 - top2) * weightY,
    top3 + (bot3 - top3) * weightY,
  ];
}

/** Full-resolution pull-push fill of subject seeds (`minimum >= 0.98`) and background seeds (`maximum <= 0.02`). */
export function referencePullPushFill(
  image: readonly RgbColor[],
  minimum: readonly number[],
  maximum: readonly number[],
  width: number,
  height: number,
): Array<{ subject: RgbaColor; background: RgbaColor }> {
  const seeds = (index: number): { subject: RgbaColor; background: RgbaColor } => {
    const color = image[index] ?? [0.0, 0.0, 0.0];
    const subjectWeight = (minimum[index] ?? 0.0) >= SURE_SUBJECT ? 1.0 : 0.0;
    const backgroundWeight = (maximum[index] ?? 1.0) <= SURE_BACKGROUND ? 1.0 : 0.0;
    return {
      subject: [color[0] * subjectWeight, color[1] * subjectWeight, color[2] * subjectWeight, subjectWeight],
      background: [
        color[0] * backgroundWeight,
        color[1] * backgroundWeight,
        color[2] * backgroundWeight,
        backgroundWeight,
      ],
    };
  };

  const levels: PyramidLevel[] = [];
  let fineWidth = width;
  let fineHeight = height;

  while (fineWidth > 1 || fineHeight > 1) {
    const coarseWidth = Math.floor((fineWidth + 1) / 2);
    const coarseHeight = Math.floor((fineHeight + 1) / 2);
    const subject: RgbaColor[] = new Array<RgbaColor>(coarseWidth * coarseHeight);
    const background: RgbaColor[] = new Array<RgbaColor>(coarseWidth * coarseHeight);
    const previous = levels[levels.length - 1];

    for (let y = 0; y < coarseHeight; y += 1) {
      for (let x = 0; x < coarseWidth; x += 1) {
        let s0 = 0.0;
        let s1 = 0.0;
        let s2 = 0.0;
        let s3 = 0.0;
        let b0 = 0.0;
        let b1 = 0.0;
        let b2 = 0.0;
        let b3 = 0.0;

        for (let dy = 0; dy < 2; dy += 1) {
          for (let dx = 0; dx < 2; dx += 1) {
            const fineX = 2 * x + dx;
            const fineY = 2 * y + dy;
            if (fineX >= fineWidth || fineY >= fineHeight) {
              continue;
            }
            const fineIndex = fineY * fineWidth + fineX;
            if (previous) {
              const ps = previous.subject[fineIndex] ?? [0.0, 0.0, 0.0, 0.0];
              const pb = previous.background[fineIndex] ?? [0.0, 0.0, 0.0, 0.0];
              s0 += ps[0];
              s1 += ps[1];
              s2 += ps[2];
              s3 += ps[3];
              b0 += pb[0];
              b1 += pb[1];
              b2 += pb[2];
              b3 += pb[3];
            } else {
              const pair = seeds(fineIndex);
              s0 += pair.subject[0];
              s1 += pair.subject[1];
              s2 += pair.subject[2];
              s3 += pair.subject[3];
              b0 += pair.background[0];
              b1 += pair.background[1];
              b2 += pair.background[2];
              b3 += pair.background[3];
            }
          }
        }
        subject[y * coarseWidth + x] = pullSum([s0, s1, s2, s3]);
        background[y * coarseWidth + x] = pullSum([b0, b1, b2, b3]);
      }
    }

    levels.push({ width: coarseWidth, height: coarseHeight, subject, background });
    fineWidth = coarseWidth;
    fineHeight = coarseHeight;
  }

  let filled: PyramidLevel | null = null;
  for (let levelIndex = levels.length - 1; levelIndex >= 0; levelIndex -= 1) {
    const level = levels[levelIndex];
    if (!level) {
      continue;
    }
    const subject: RgbaColor[] = new Array<RgbaColor>(level.width * level.height);
    const background: RgbaColor[] = new Array<RgbaColor>(level.width * level.height);
    for (let i = 0; i < level.subject.length; i += 1) {
      const seedS = level.subject[i] ?? [0.0, 0.0, 0.0, 0.0];
      const seedB = level.background[i] ?? [0.0, 0.0, 0.0, 0.0];
      if (filled) {
        const x = i % level.width;
        const y = Math.floor(i / level.width);
        subject[i] = fillWith(
          seedS,
          sampleCoarse(filled.subject, filled.width, filled.height, x, y, level.width, level.height),
        );
        background[i] = fillWith(
          seedB,
          sampleCoarse(filled.background, filled.width, filled.height, x, y, level.width, level.height),
        );
      } else {
        subject[i] = normalized(seedS);
        background[i] = normalized(seedB);
      }
    }
    filled = { width: level.width, height: level.height, subject, background };
  }

  const results: Array<{ subject: RgbaColor; background: RgbaColor }> = [];
  for (let i = 0; i < width * height; i += 1) {
    const pair = seeds(i);
    if (!filled) {
      results.push({ subject: [0.0, 0.0, 0.0, 0.0], background: [0.0, 0.0, 0.0, 0.0] });
      continue;
    }
    const x = i % width;
    const y = Math.floor(i / width);
    results.push({
      subject: fillWith(
        pair.subject,
        sampleCoarse(filled.subject, filled.width, filled.height, x, y, width, height),
      ),
      background: fillWith(
        pair.background,
        sampleCoarse(filled.background, filled.width, filled.height, x, y, width, height),
      ),
    });
  }
  return results;
}

/** Plain CPU consistent edge colors returning premultiplied cutout `(F * alpha, alpha)`. */
export function referenceConsistentColors(
  color: readonly RgbColor[],
  maskAlpha: readonly number[],
  width: number,
  height: number,
  protectsSubject: boolean,
): RgbaColor[] {
  const mask = maskAlpha.map((v) => Math.min(Math.max(v, 0.0), 1.0));
  const minimum = referenceMorphologyExtreme(mask, width, height, 2, true);
  const maximum = referenceMorphologyExtreme(mask, width, height, 2, false);
  const fills = referencePullPushFill(color, minimum, maximum, width, height);

  const pixelCount = width * height;
  const subjects: RgbColor[] = new Array<RgbColor>(pixelCount);
  const backgrounds: RgbColor[] = new Array<RgbColor>(pixelCount);
  const coverages = new Array<number>(pixelCount).fill(0.0);
  const trustValues = new Array<number>(pixelCount).fill(0.0);

  for (let i = 0; i < pixelCount; i += 1) {
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const fill = fills[i];
    const sub: RgbColor = fill ? [fill.subject[0], fill.subject[1], fill.subject[2]] : [0.0, 0.0, 0.0];
    const bg: RgbColor = fill ? [fill.background[0], fill.background[1], fill.background[2]] : [0.0, 0.0, 0.0];
    const subWeight = fill ? fill.subject[3] : 0.0;
    const bgWeight = fill ? fill.background[3] : 0.0;

    const ax0 = sub[0] - bg[0];
    const ax1 = sub[1] - bg[1];
    const ax2 = sub[2] - bg[2];
    const axisLengthSq = ax0 * ax0 + ax1 * ax1 + ax2 * ax2;
    const safeAxisLength = Math.max(axisLengthSq, 1e-8);
    const proj = ((c[0] - bg[0]) * ax0 + (c[1] - bg[1]) * ax1 + (c[2] - bg[2]) * ax2) / safeAxisLength;
    const coverage = Math.min(Math.max(proj, 0.0), 1.0);

    const off0 = c[0] - (coverage * sub[0] + (1.0 - coverage) * bg[0]);
    const off1 = c[1] - (coverage * sub[1] + (1.0 - coverage) * bg[1]);
    const off2 = c[2] - (coverage * sub[2] + (1.0 - coverage) * bg[2]);
    const offSq = off0 * off0 + off1 * off1 + off2 * off2;
    const fit = 1.0 - smoothstep(FIT_LOW, FIT_HIGH, offSq / safeAxisLength);
    const trust = smoothstep(SEPARATION_LOW, SEPARATION_HIGH, axisLengthSq) * fit * subWeight * bgWeight;

    subjects[i] = sub;
    backgrounds[i] = bg;
    coverages[i] = coverage;
    trustValues[i] = trust;
  }

  const blurredTrust = new Array<number>(pixelCount).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0.0;
      for (let dy = -2; dy <= 2; dy += 1) {
        const sy = Math.min(Math.max(y + dy, 0), height - 1);
        for (let dx = -2; dx <= 2; dx += 1) {
          const sx = Math.min(Math.max(x + dx, 0), width - 1);
          sum += trustValues[sy * width + sx] ?? 0.0;
        }
      }
      blurredTrust[y * width + x] = sum / 25.0;
    }
  }

  const output: RgbaColor[] = new Array<RgbaColor>(pixelCount);
  for (let i = 0; i < pixelCount; i += 1) {
    const c = color[i] ?? [0.0, 0.0, 0.0];
    const alpha = mask[i] ?? 0.0;
    let result: RgbColor = c;

    if ((minimum[i] ?? 0.0) < SURE_SUBJECT) {
      const sub = subjects[i] ?? [0.0, 0.0, 0.0];
      const bg = backgrounds[i] ?? [0.0, 0.0, 0.0];
      let coverage = coverages[i] ?? 0.0;
      if (protectsSubject && alpha < SURE_SUBJECT) {
        coverage = Math.max(coverage, alpha);
      }
      const oneMinus = 1.0 - coverage;
      const estimate: [number, number, number] = [
        sub[0] + coverage * (c[0] - coverage * sub[0] - oneMinus * bg[0]),
        sub[1] + coverage * (c[1] - coverage * sub[1] - oneMinus * bg[1]),
        sub[2] + coverage * (c[2] - coverage * sub[2] - oneMinus * bg[2]),
      ];
      const step: [number, number, number] = [
        estimate[0] - c[0],
        estimate[1] - c[1],
        estimate[2] - c[2],
      ];
      let scale = 1.0;
      for (let ch = 0; ch < 3; ch += 1) {
        const colorCh = c[ch] ?? 0.0;
        const stepCh = step[ch] ?? 0.0;
        const upper = Math.max(colorCh, 1.0);
        const lower = Math.min(colorCh, 0.0);
        if (stepCh > 0.0) {
          scale = Math.min(scale, (upper - colorCh) / stepCh);
        } else if (stepCh < 0.0) {
          scale = Math.min(scale, (lower - colorCh) / stepCh);
        }
      }
      scale = Math.max(scale, 0.0);
      const trust = Math.min(Math.max(blurredTrust[i] ?? 0.0, 0.0), 1.0);
      result = [
        c[0] + step[0] * scale * trust,
        c[1] + step[1] * scale * trust,
        c[2] + step[2] * scale * trust,
      ];
    }
    output[i] = [result[0] * alpha, result[1] * alpha, result[2] * alpha, alpha];
  }
  return output;
}
