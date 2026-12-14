import { describe, expect, it } from 'vitest';
import {
  MATTE_CONFIGURATION_PHOTO,
  MATTE_CONFIGURATION_VIDEO,
  createMatteConfiguration,
  resolveColorMaskExponent,
  resolveEdgeFeather,
  resolveEdgeShift,
  resolveEdgeTint,
  resolveEdgeTintBand,
  resolveGuidedFilterPlan,
  resolveInwardFeatherWidth,
  resolveLargeKernelSize,
  resolveLargePassScale,
  resolveOddKernelSize,
  resolveSmallKernelSize,
  resolveTemporalSmoothing,
} from '../src/configuration.js';

describe('MatteConfiguration presets and resolution', () => {
  it('matches MatteKit 0.4.0 photo and video presets', () => {
    expect(MATTE_CONFIGURATION_PHOTO).toEqual({
      colorEstimation: { kind: 'consistent', protectsSubject: true },
      edgeTint: 0.5,
      maskChannel: 'automatic',
      largeBlurSize: { kind: 'automatic' },
      smallBlurSize: 7,
      largePassScale: 1.0,
      maskRefinement: null,
      edge: { shift: 0.0, feather: 0.0, inwardFeather: null },
      colorMaskExponent: 1.0,
      outputsForeground: false,
      alphaFormat: 'straight',
      temporalSmoothing: 0.0,
    });

    expect(MATTE_CONFIGURATION_VIDEO.largePassScale).toBe(0.5);
    expect(MATTE_CONFIGURATION_VIDEO.alphaFormat).toBe('premultiplied');
    expect(MATTE_CONFIGURATION_VIDEO.temporalSmoothing).toBe(0.6);
    expect(MATTE_CONFIGURATION_VIDEO.colorEstimation).toEqual({
      kind: 'consistent',
      protectsSubject: true,
    });
  });

  it('clamps out-of-range numeric values', () => {
    const config = createMatteConfiguration({
      edgeTint: 2.5,
      largePassScale: 0.1,
      colorMaskExponent: 9.0,
      temporalSmoothing: 1.0,
      edge: {
        shift: -40.0,
        feather: 100.0,
        inwardFeather: { kind: 'pixels', pixels: 80.0 },
      },
    });

    expect(resolveEdgeTint(config)).toBe(1.0);
    expect(resolveLargePassScale(config)).toBe(0.25);
    expect(resolveColorMaskExponent(config)).toBe(4.0);
    expect(resolveTemporalSmoothing(config)).toBe(0.95);
    expect(resolveEdgeShift(config)).toBe(-16.0);
    expect(resolveEdgeFeather(config)).toBe(32.0);
    expect(resolveInwardFeatherWidth(config, 1000)).toBe(32.0);
  });

  it('replaces NaN and infinite values with safe defaults', () => {
    const config = createMatteConfiguration({
      edgeTint: Number.NaN,
      largePassScale: Number.POSITIVE_INFINITY,
      colorMaskExponent: Number.NEGATIVE_INFINITY,
      temporalSmoothing: Number.NaN,
      edge: {
        shift: Number.POSITIVE_INFINITY,
        feather: Number.NaN,
        inwardFeather: { kind: 'pixels', pixels: Number.NaN },
      },
    });

    expect(resolveEdgeTint(config)).toBe(0.0);
    expect(resolveLargePassScale(config)).toBe(1.0);
    expect(resolveColorMaskExponent(config)).toBe(1.0);
    expect(resolveTemporalSmoothing(config)).toBe(0.0);
    expect(resolveEdgeShift(config)).toBe(0.0);
    expect(resolveEdgeFeather(config)).toBe(0.0);
    expect(resolveInwardFeatherWidth(config, 1000)).toBe(0.0);
  });

  it('resolves odd kernel sizes and automatic large blur kernel', () => {
    expect(resolveOddKernelSize(4, 3)).toBe(5);
    expect(resolveOddKernelSize(1, 3)).toBe(3);
    expect(resolveOddKernelSize(7, 3)).toBe(7);

    expect(resolveLargeKernelSize(MATTE_CONFIGURATION_PHOTO, 1080)).toBe(131);
    expect(resolveLargeKernelSize(MATTE_CONFIGURATION_PHOTO, 40)).toBe(9);

    const fixedLarge = createMatteConfiguration({
      largeBlurSize: { kind: 'pixels', pixels: 12 },
      smallBlurSize: 2,
    });
    expect(resolveLargeKernelSize(fixedLarge, 1080)).toBe(13);
    expect(resolveSmallKernelSize(fixedLarge)).toBe(3);
  });

  it('scales edge tint band and automatic inward feather width with image dimensions', () => {
    expect(resolveEdgeTintBand(1080)).toBe(4);
    expect(resolveEdgeTintBand(200)).toBe(2);
    expect(resolveEdgeTintBand(8000)).toBe(16);

    const autoInward = createMatteConfiguration({
      edge: { inwardFeather: { kind: 'automatic' } },
    });
    expect(resolveInwardFeatherWidth(autoInward, 2000)).toBe(10.0);
    expect(resolveInwardFeatherWidth(autoInward, 100)).toBe(2.0);
    expect(resolveInwardFeatherWidth(autoInward, 10000)).toBe(24.0);
    expect(resolveInwardFeatherWidth(MATTE_CONFIGURATION_PHOTO, 2000)).toBe(0.0);
  });

  it('computes Fast Guided Filter plan with downsampling above 1080 px short side', () => {
    const planSmall = resolveGuidedFilterPlan(
      { kind: 'guidedFilter', radius: null, epsilon: 0.0001 },
      640,
      480,
    );
    expect(planSmall).toEqual({
      guideWidth: 640,
      guideHeight: 480,
      guideRadius: 14,
      kernelSize: 29,
      epsilon: 0.0001,
    });

    const planLarge = resolveGuidedFilterPlan(
      { kind: 'guidedFilter', radius: null, epsilon: 0.0 },
      3840,
      2160,
    );
    expect(planLarge.guideWidth).toBe(1920);
    expect(planLarge.guideHeight).toBe(1080);
    expect(planLarge.guideRadius).toBe(33);
    expect(planLarge.kernelSize).toBe(67);
    expect(planLarge.epsilon).toBe(1e-6);
  });
});
