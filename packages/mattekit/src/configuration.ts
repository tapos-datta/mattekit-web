/** Kernel size of the first, large Blur-Fusion pass. */
export type BlurSize = { readonly kind: 'automatic' } | { readonly kind: 'pixels'; readonly pixels: number };

/** Alpha representation of RGBA output pixels. */
export type AlphaFormat = 'straight' | 'premultiplied';

/** Optional mask refinement that runs before foreground estimation. */
export type MaskRefinement = {
  readonly kind: 'guidedFilter';
  /** Window radius in full-resolution pixels. `null` uses 3% of the short image side, minimum 2 px. */
  readonly radius: number | null;
  /** Regularization on linear 0..1 colors. Smaller values follow image edges more tightly. */
  readonly epsilon: number;
};

/** Which channel of the mask image holds the matte. */
export type MaskChannel = 'automatic' | 'red' | 'alpha';

/** Width of an inward feather applied to color stages only. */
export type FeatherWidth =
  | { readonly kind: 'automatic' }
  | { readonly kind: 'pixels'; readonly pixels: number };

/** Optional modification of the mask boundary applied after mask refinement. */
export interface EdgeAdjustment {
  /** Boundary shift in pixels, from -16 to 16. Negative shrinks; positive grows. */
  readonly shift: number;
  /** Gaussian softening sigma in pixels, from 0 to 32. */
  readonly feather: number;
  /** Fade toward the inside of the boundary for color stages only. `null` disables it. */
  readonly inwardFeather: FeatherWidth | null;
}

/** Foreground color estimation strategy. */
export type ColorEstimation =
  | { readonly kind: 'consistent'; readonly protectsSubject: boolean }
  | { readonly kind: 'blurFusion' };

/** Settings for one refinement. Photo and video share the same pipeline and differ only in these values. */
export interface MatteConfiguration {
  readonly colorEstimation: ColorEstimation;
  readonly edgeTint: number;
  readonly maskChannel: MaskChannel;
  readonly largeBlurSize: BlurSize;
  readonly smallBlurSize: number;
  readonly largePassScale: number;
  readonly maskRefinement: MaskRefinement | null;
  readonly edge: EdgeAdjustment;
  readonly colorMaskExponent: number;
  readonly outputsForeground: boolean;
  readonly alphaFormat: AlphaFormat;
  readonly temporalSmoothing: number;
}

/** Partial override accepted by configuration helpers and processor calls. */
export type MatteConfigurationInput = Omit<Partial<MatteConfiguration>, 'edge'> & {
  readonly edge?: Partial<EdgeAdjustment>;
};

/** Resolved guided-filter parameters for one image size. */
export interface GuidedFilterPlan {
  readonly guideWidth: number;
  readonly guideHeight: number;
  readonly guideRadius: number;
  readonly kernelSize: number;
  readonly epsilon: number;
}

export const EDGE_ADJUSTMENT_NONE: EdgeAdjustment = Object.freeze({
  shift: 0.0,
  feather: 0.0,
  inwardFeather: null,
});

/** Full quality preset for still images and stickers. */
export const MATTE_CONFIGURATION_PHOTO: MatteConfiguration = Object.freeze({
  colorEstimation: Object.freeze({ kind: 'consistent', protectsSubject: true }),
  edgeTint: 0.5,
  maskChannel: 'automatic',
  largeBlurSize: Object.freeze({ kind: 'automatic' }),
  smallBlurSize: 7,
  largePassScale: 1.0,
  maskRefinement: null,
  edge: EDGE_ADJUSTMENT_NONE,
  colorMaskExponent: 1.0,
  outputsForeground: false,
  alphaFormat: 'straight',
  temporalSmoothing: 0.0,
});

/** Live video preset: half-resolution large pass, premultiplied alpha, and temporal smoothing. */
export const MATTE_CONFIGURATION_VIDEO: MatteConfiguration = Object.freeze({
  ...MATTE_CONFIGURATION_PHOTO,
  largePassScale: 0.5,
  alphaFormat: 'premultiplied',
  temporalSmoothing: 0.6,
});

/** Builds a full `MatteConfiguration` by merging partial overrides onto a base preset (defaults to photo). */
export function createMatteConfiguration(
  overrides: MatteConfigurationInput = {},
  base: MatteConfiguration = MATTE_CONFIGURATION_PHOTO,
): MatteConfiguration {
  const edge: EdgeAdjustment = overrides.edge
    ? {
        shift: overrides.edge.shift ?? base.edge.shift,
        feather: overrides.edge.feather ?? base.edge.feather,
        inwardFeather:
          overrides.edge.inwardFeather !== undefined
            ? overrides.edge.inwardFeather
            : base.edge.inwardFeather,
      }
    : base.edge;

  return {
    colorEstimation: overrides.colorEstimation ?? base.colorEstimation,
    edgeTint: overrides.edgeTint ?? base.edgeTint,
    maskChannel: overrides.maskChannel ?? base.maskChannel,
    largeBlurSize: overrides.largeBlurSize ?? base.largeBlurSize,
    smallBlurSize: overrides.smallBlurSize ?? base.smallBlurSize,
    largePassScale: overrides.largePassScale ?? base.largePassScale,
    maskRefinement:
      overrides.maskRefinement !== undefined ? overrides.maskRefinement : base.maskRefinement,
    edge,
    colorMaskExponent: overrides.colorMaskExponent ?? base.colorMaskExponent,
    outputsForeground: overrides.outputsForeground ?? base.outputsForeground,
    alphaFormat: overrides.alphaFormat ?? base.alphaFormat,
    temporalSmoothing: overrides.temporalSmoothing ?? base.temporalSmoothing,
  };
}

export const AUTOMATIC_REFERENCE_SHORT_SIDE = 1080.0;
export const AUTOMATIC_REFERENCE_KERNEL_SIZE = 131.0;
export const AUTOMATIC_MINIMUM_KERNEL_SIZE = 9;
export const GUIDED_FILTER_MAXIMUM_SHORT_SIDE = 1080.0;
export const GUIDED_FILTER_RELATIVE_RADIUS = 0.03;
export const GUIDED_FILTER_MINIMUM_RADIUS = 2;
export const GUIDED_FILTER_MINIMUM_EPSILON = 1e-6;
export const MAXIMUM_EDGE_SHIFT = 16.0;
export const MAXIMUM_EDGE_FEATHER = 32.0;
export const MINIMUM_COLOR_MASK_EXPONENT = 1.0;
export const MAXIMUM_COLOR_MASK_EXPONENT = 4.0;
export const EDGE_TINT_REFERENCE_BAND = 4.0;
export const EDGE_TINT_MINIMUM_BAND = 2;
export const EDGE_TINT_MAXIMUM_BAND = 16;
export const INWARD_FEATHER_ANTIALIAS_SIGMA = 0.8;
export const INWARD_FEATHER_RELATIVE_WIDTH = 0.005;
export const INWARD_FEATHER_AUTOMATIC_MINIMUM = 2.0;
export const INWARD_FEATHER_AUTOMATIC_MAXIMUM = 24.0;
export const MAXIMUM_INWARD_FEATHER = 32.0;
export const MAXIMUM_TEMPORAL_SMOOTHING = 0.95;

function clampFinite(value: number, minimum: number, maximum: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(Math.max(value, minimum), maximum);
}

/** Clamps to at least `minimum` and rounds even sizes up to the next odd integer. */
export function resolveOddKernelSize(size: number, minimum: number): number {
  const safeSize = Number.isFinite(size) ? Math.trunc(size) : minimum;
  const clamped = Math.max(safeSize, minimum);
  return clamped % 2 === 0 ? clamped + 1 : clamped;
}

export function resolveLargeKernelSize(configuration: MatteConfiguration, shortSide: number): number {
  if (configuration.largeBlurSize.kind === 'automatic') {
    const scaled = (AUTOMATIC_REFERENCE_KERNEL_SIZE * shortSide) / AUTOMATIC_REFERENCE_SHORT_SIDE;
    return resolveOddKernelSize(Math.round(scaled), AUTOMATIC_MINIMUM_KERNEL_SIZE);
  }
  return resolveOddKernelSize(configuration.largeBlurSize.pixels, 3);
}

export function resolveSmallKernelSize(configuration: MatteConfiguration): number {
  return resolveOddKernelSize(configuration.smallBlurSize, 3);
}

export function resolveLargePassScale(configuration: MatteConfiguration): number {
  return clampFinite(configuration.largePassScale, 0.25, 1.0, 1.0);
}

export function resolveEdgeShift(configuration: MatteConfiguration): number {
  return clampFinite(configuration.edge.shift, -MAXIMUM_EDGE_SHIFT, MAXIMUM_EDGE_SHIFT, 0.0);
}

export function resolveEdgeFeather(configuration: MatteConfiguration): number {
  return clampFinite(configuration.edge.feather, 0.0, MAXIMUM_EDGE_FEATHER, 0.0);
}

export function resolveColorMaskExponent(configuration: MatteConfiguration): number {
  return clampFinite(
    configuration.colorMaskExponent,
    MINIMUM_COLOR_MASK_EXPONENT,
    MAXIMUM_COLOR_MASK_EXPONENT,
    1.0,
  );
}

export function resolveEdgeTint(configuration: MatteConfiguration): number {
  return clampFinite(configuration.edgeTint, 0.0, 1.0, 0.0);
}

export function resolveEdgeTintBand(shortSide: number): number {
  const scaled = Math.round((EDGE_TINT_REFERENCE_BAND * shortSide) / AUTOMATIC_REFERENCE_SHORT_SIDE);
  return Math.min(Math.max(scaled, EDGE_TINT_MINIMUM_BAND), EDGE_TINT_MAXIMUM_BAND);
}

export function resolveInwardFeatherWidth(configuration: MatteConfiguration, longSide: number): number {
  const inwardFeather = configuration.edge.inwardFeather;
  if (inwardFeather === null) {
    return 0.0;
  }
  if (inwardFeather.kind === 'automatic') {
    const width = Math.round(longSide * INWARD_FEATHER_RELATIVE_WIDTH);
    return Math.min(
      Math.max(width, INWARD_FEATHER_AUTOMATIC_MINIMUM),
      INWARD_FEATHER_AUTOMATIC_MAXIMUM,
    );
  }
  return clampFinite(inwardFeather.pixels, 0.0, MAXIMUM_INWARD_FEATHER, 0.0);
}

export function resolveTemporalSmoothing(configuration: MatteConfiguration): number {
  return clampFinite(configuration.temporalSmoothing, 0.0, MAXIMUM_TEMPORAL_SMOOTHING, 0.0);
}

export function resolveGuidedFilterPlan(
  refinement: MaskRefinement,
  width: number,
  height: number,
): GuidedFilterPlan {
  const shortSide = Math.min(width, height);
  const fullRadius =
    refinement.radius !== null && Number.isFinite(refinement.radius)
      ? Math.max(1, Math.trunc(refinement.radius))
      : Math.max(GUIDED_FILTER_MINIMUM_RADIUS, Math.round(shortSide * GUIDED_FILTER_RELATIVE_RADIUS));
  const scale = Math.min(1.0, GUIDED_FILTER_MAXIMUM_SHORT_SIDE / shortSide);
  const guideWidth = Math.max(1, Math.round(width * scale));
  const guideHeight = Math.max(1, Math.round(height * scale));
  const guideRadius = Math.max(1, Math.round(fullRadius * scale));
  const epsilon = Number.isFinite(refinement.epsilon)
    ? Math.max(refinement.epsilon, GUIDED_FILTER_MINIMUM_EPSILON)
    : 0.0001;

  return {
    guideWidth,
    guideHeight,
    guideRadius,
    kernelSize: 2 * guideRadius + 1,
    epsilon,
  };
}
