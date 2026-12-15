import type { AlphaFormat } from '../configuration.js';
import type { GpuAllocationStats, MatteColorSpace, MatteImageInput } from '../types.js';

/** GPU texture pixel formats used across the refinement pipeline. */
export type GpuPixelFormat =
  'rgba16float' | 'r32float' | 'rg32float' | 'rgba32float' | 'rgba8unorm';

/** Opaque handle to a GPU texture owned either by the pool or by a result/session. */
export interface GpuTextureHandle {
  readonly width: number;
  readonly height: number;
  readonly format: GpuPixelFormat;
  destroy(): void;
}

export type BoxBlurBorderMode = 'zero' | 'clamp';
export type MorphologyOperation = 'min' | 'max';
export type ReductionOperation = 'min' | 'mean';

/** Borrow function passed into stage encoders so all intermediate textures return to the pool automatically. */
export type TextureBorrower = (
  width: number,
  height: number,
  format: GpuPixelFormat,
) => GpuTextureHandle;

/** Recorded command batch submitted atomically to the GPU queue. */
export interface GpuCommandRecorder {
  dispatch(
    kernelName: string,
    readTextures: readonly GpuTextureHandle[],
    writeTextures: readonly GpuTextureHandle[],
    width: number,
    height: number,
    uniforms?: Float32Array,
  ): void;

  boxBlur(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    kernelSize: number,
    borderMode: BoxBlurBorderMode,
    borrow: TextureBorrower,
  ): void;

  gaussianBlur(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    sigma: number,
    borrow: TextureBorrower,
  ): void;

  morphology(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    kernelSize: number,
    operation: MorphologyOperation,
    borrow: TextureBorrower,
  ): void;

  bilinearScale(source: GpuTextureHandle, destination: GpuTextureHandle): void;

  reduce2D(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    operation: ReductionOperation,
    borrow: TextureBorrower,
  ): void;
}

/** Internal GPU backend boundary isolating WebGPU specifics from MatteKit pipeline orchestration. */
export interface GpuBackend {
  readonly maximumTextureSide: number;
  /** Largest texture in bytes that the device can initialize, because implementations stage it in one buffer. */
  readonly maximumTextureBytes: number;
  readonly textureAllocationCount: number;
  readonly pooledTextureBytes: number;
  readonly allocationStats: GpuAllocationStats;
  readonly isDisposed: boolean;

  assertReady(): void;
  reusableTextureBytes(width: number, height: number): number;
  checkOutTexture(width: number, height: number, format: GpuPixelFormat): GpuTextureHandle;
  checkInTextures(textures: readonly GpuTextureHandle[]): void;
  createStandaloneTexture(width: number, height: number, format: GpuPixelFormat): GpuTextureHandle;

  /** Uploads `input` as linear Display P3 with the bottom row first. Result readback restores both. */
  uploadLinearImage(
    input: MatteImageInput,
    colorSpace: MatteColorSpace,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): Promise<GpuTextureHandle>;

  /** Uploads the stored mask values at the target size, with the bottom row first. */
  uploadRawMask(
    input: MatteImageInput,
    targetWidth: number,
    targetHeight: number,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): Promise<GpuTextureHandle>;

  beginCommands(): GpuCommandRecorder;
  submitCommands(recorder: GpuCommandRecorder): Promise<void>;

  readLinearRgbaAsSrgbImageData(
    texture: GpuTextureHandle,
    alphaFormat: AlphaFormat,
    sourceIsPremultiplied: boolean,
    colorSpace: MatteColorSpace,
  ): Promise<ImageData>;

  readScalarMaskAsImageData(texture: GpuTextureHandle): Promise<ImageData>;

  purgeCaches(): void;
  dispose(): void;
}

/** Returns bytes per pixel for a supported `GpuPixelFormat`. */
export function bytesPerPixel(format: GpuPixelFormat): number {
  switch (format) {
    case 'rgba8unorm':
    case 'r32float':
      return 4;
    case 'rgba16float':
    case 'rg32float':
      return 8;
    case 'rgba32float':
      return 16;
  }
}
