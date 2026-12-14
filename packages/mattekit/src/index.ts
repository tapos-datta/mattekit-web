export const MATTEKIT_VERSION = '0.1.0';

/** Browser graphics and compute APIs required by MatteKit runtime backends. */
export interface RuntimeCapabilities {
  readonly webgpu: boolean;
  readonly webAssembly: boolean;
  readonly canvas: boolean;
  readonly offscreenCanvas: boolean;
}

/** Detects browser APIs available in the current execution environment. */
export function detectRuntimeCapabilities(): RuntimeCapabilities {
  const hasNavigator = typeof navigator !== 'undefined';
  const hasDocument = typeof document !== 'undefined';

  return {
    webgpu: hasNavigator && 'gpu' in navigator && navigator.gpu !== undefined,
    webAssembly: typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function',
    canvas: hasDocument && typeof HTMLCanvasElement !== 'undefined',
    offscreenCanvas: typeof OffscreenCanvas !== 'undefined',
  };
}

export {
  EDGE_ADJUSTMENT_NONE,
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
} from './configuration.js';
export type {
  AlphaFormat,
  BlurSize,
  ColorEstimation,
  EdgeAdjustment,
  FeatherWidth,
  GuidedFilterPlan,
  MaskChannel,
  MaskRefinement,
  MatteConfiguration,
  MatteConfigurationInput,
} from './configuration.js';

export { MatteError } from './errors.js';
export type { MatteErrorCode } from './errors.js';

export { MatteProcessor } from './processor.js';
export type { MatteProcessorOptions } from './processor.js';

export { DEFAULT_MAX_MEMORY_BYTES, estimateRefinementBytes } from './engine/memoryEstimate.js';

export type {
  GpuAllocationStats,
  MaskProvider,
  MatteColorSpace,
  MatteImageInput,
  MatteResult,
  RefineOptions,
} from './types.js';
