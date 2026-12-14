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
