import type { AlphaFormat, MatteConfiguration } from './configuration.js';

/** Color space for input image decoding and output readback. */
export type MatteColorSpace = 'srgb' | 'display-p3';

/** Standard browser image sources accepted by MatteKit Web. */
export type MatteImageInput =
  | ImageBitmap
  | HTMLCanvasElement
  | OffscreenCanvas
  | ImageData
  | HTMLImageElement
  | VideoFrame;

/** Optional per-call execution options for `refine` and `cutout`. */
export interface RefineOptions {
  readonly signal?: AbortSignal;
  /** Explicit color space for the input photo and output `ImageData`. Defaults to `image.colorSpace` for `ImageData` or `'srgb'`. */
  readonly colorSpace?: MatteColorSpace;
}

/** Cumulative GPU allocation counts across all resource categories. */
export interface GpuAllocationStats {
  readonly pooledTextures: number;
  readonly standaloneTextures: number;
  readonly transientTextures: number;
  readonly buffers: number;
  readonly total: number;
}

/** Contract for local segmentation adapters that generate a mask for an image. */
export interface MaskProvider {
  mask(image: MatteImageInput, options?: RefineOptions): Promise<MatteImageInput>;
  readonly recommendedConfiguration?: MatteConfiguration;
}

/**
 * Public result returned by `MatteProcessor.refine` and `MatteProcessor.cutout`.
 * Note: GPU textures owned by a result depend on the processor's `GPUDevice`, so reading
 * from a result after `processor.dispose()` throws `MatteError` with code `'disposed'`.
 */
export interface MatteResult {
  readonly width: number;
  readonly height: number;
  readonly alphaFormat: AlphaFormat;
  readonly colorSpace: MatteColorSpace;
  /** Returns the refined RGBA cutout as 8-bit `ImageData` in `colorSpace` and `alphaFormat`. */
  toImageData(): Promise<ImageData>;
  /** Returns the final grayscale mask (alpha 255) as 8-bit `ImageData`. */
  toMaskImageData(): Promise<ImageData>;
  /** Returns the decontaminated foreground colors (alpha 255), or `null` if `outputsForeground` was `false`. */
  toForegroundImageData(): Promise<ImageData | null>;
  /** Encodes the cutout as a lossless straight-alpha PNG `Blob`, regardless of `alphaFormat`. */
  toPngBlob(): Promise<Blob>;
  /** Releases GPU textures owned by this result. */
  dispose(): void;
}
