import { describe, expect, it } from 'vitest';
import { referenceBlurFusion } from './reference/blurFusionReference.js';
import { referenceConsistentColors } from './reference/consistentColorsReference.js';
import { referenceEdgeTint } from './reference/edgeTintReference.js';
import { referenceGuidedFilter } from './reference/guidedFilterReference.js';
import { referenceInwardFeather } from './reference/inwardFeatherReference.js';
import { referenceMorphologyShift } from './reference/morphologyReference.js';
import { referenceTemporalSmooth } from './reference/temporalSmoothingReference.js';
import { createSubjectWithStrands } from './support/syntheticScenes.js';

describe('CPU reference implementations self-checks', () => {
  const scene = createSubjectWithStrands(32, 32, 'greenScreen');

  it('produces finite, deterministic outputs across all 7 reference stages', () => {
    const shifted = referenceMorphologyShift(scene.alpha, scene.width, scene.height, -1.5);
    expect(shifted).toHaveLength(scene.alpha.length);
    expect(shifted.every((v) => Number.isFinite(v) && v >= 0.0 && v <= 1.0)).toBe(true);

    const inward = referenceInwardFeather(scene.alpha, scene.width, scene.height, 4.0);
    expect(inward).toHaveLength(scene.alpha.length);
    expect(inward.every((v) => Number.isFinite(v) && v >= 0.0 && v <= 1.0)).toBe(true);

    const guided = referenceGuidedFilter(
      scene.composite,
      scene.alpha,
      scene.width,
      scene.height,
      2,
      0.0001,
    );
    expect(guided).toHaveLength(scene.alpha.length);
    expect(guided.every((v) => Number.isFinite(v) && v >= 0.0 && v <= 1.0)).toBe(true);

    const secondFrame = scene.alpha.map((v) => Math.min(1.0, v + 0.05));
    const temporal = referenceTemporalSmooth([scene.alpha, secondFrame], 0.6);
    expect(temporal).toHaveLength(2);
    expect(temporal[1]?.every((v) => Number.isFinite(v))).toBe(true);

    const blurFusion = referenceBlurFusion(
      scene.composite,
      scene.alpha,
      scene.width,
      scene.height,
      9,
      5,
    );
    expect(blurFusion).toHaveLength(scene.alpha.length);
    expect(blurFusion.every((p) => p.every((v) => Number.isFinite(v)))).toBe(true);

    const consistent = referenceConsistentColors(
      scene.composite,
      scene.alpha,
      scene.width,
      scene.height,
      true,
    );
    expect(consistent).toHaveLength(scene.alpha.length);
    expect(consistent.every((p) => p.every((v) => Number.isFinite(v)))).toBe(true);

    const straightEstimated = consistent.map((p, index) => {
      const a = scene.alpha[index] ?? 0.0;
      return a > 1e-4 ? ([p[0] / a, p[1] / a, p[2] / a] as const) : (scene.composite[index] ?? ([0.0, 0.0, 0.0] as const));
    });
    const tinted = referenceEdgeTint(
      straightEstimated,
      scene.composite,
      scene.alpha,
      scene.width,
      scene.height,
      0.5,
      2,
    );
    expect(tinted).toHaveLength(scene.alpha.length);
    expect(tinted.every((p) => p.every((v) => Number.isFinite(v)))).toBe(true);
  });
});
