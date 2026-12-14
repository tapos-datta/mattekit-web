import {
  resolveColorMaskExponent,
  resolveEdgeTint,
  resolveEdgeTintBand,
  resolveLargeKernelSize,
  resolveLargePassScale,
  resolveOddKernelSize,
  resolveSmallKernelSize,
} from '../configuration.js';
import type { MatteConfiguration } from '../configuration.js';
import type { MatteColorSpace, MatteImageInput } from '../types.js';
import type {
  GpuBackend,
  GpuCommandRecorder,
  GpuPixelFormat,
  GpuTextureHandle,
  TextureBorrower,
} from './backend.js';
import { ConsistentColors } from './consistentColors.js';
import { EdgeTint } from './edgeTint.js';
import { MaskPreparation } from './maskPreparation.js';
import type { PreparedMasks, TemporalMask } from './maskPreparation.js';
import { PullPushFill } from './pullPushFill.js';

/** Standalone textures and borrowed pool textures produced by one encoded refinement. */
export interface RefinementJob {
  /** Linear RGBA premultiplied cutout, owned by the caller/result (not pooled). */
  readonly output: GpuTextureHandle;
  /** Final scalar mask (`r32float`), owned by the caller/result (not pooled). */
  readonly mask: GpuTextureHandle;
  /** Optional linear RGB decontaminated foreground with alpha 1, owned by the caller/result. */
  readonly foreground: GpuTextureHandle | null;
  /** Pooled intermediate textures to return once GPU execution finishes or fails. */
  readonly borrowedTextures: readonly GpuTextureHandle[];
}

/**
 * Shared GPU refinement orchestrator for photo and video paths.
 * Encodes mask preparation, ConsistentColors or two-pass Blur-Fusion, and optional EdgeTint.
 */
export class MatteEngine {
  readonly backend: GpuBackend;
  private readonly maskPreparation: MaskPreparation;
  private readonly consistentColors: ConsistentColors;
  private readonly edgeTint: EdgeTint;

  constructor(backend: GpuBackend) {
    this.backend = backend;
    this.maskPreparation = new MaskPreparation();
    const fill = new PullPushFill();
    this.consistentColors = new ConsistentColors(fill);
    this.edgeTint = new EdgeTint(fill);
  }

  async encodeRefinement(
    imageInput: MatteImageInput,
    maskInput: MatteImageInput,
    width: number,
    height: number,
    configuration: MatteConfiguration,
    recorder: GpuCommandRecorder,
    options?: {
      readonly colorSpace?: MatteColorSpace;
      readonly providedOutput?: GpuTextureHandle;
      readonly temporal?: TemporalMask | null;
    },
  ): Promise<RefinementJob> {
    const borrowed: GpuTextureHandle[] = [];
    const borrow: TextureBorrower = (
      textureWidth: number,
      textureHeight: number,
      format: GpuPixelFormat,
    ): GpuTextureHandle => {
      const texture = this.backend.checkOutTexture(textureWidth, textureHeight, format);
      borrowed.push(texture);
      return texture;
    };

    let output: GpuTextureHandle | null = null;
    let maskCopy: GpuTextureHandle | null = null;
    let foreground: GpuTextureHandle | null = null;

    try {
      const imageTexture = await this.backend.uploadLinearImage(
        imageInput,
        options?.colorSpace ?? 'srgb',
        recorder,
        borrow,
      );
      const renderedMask = await this.backend.uploadRawMask(
        maskInput,
        width,
        height,
        recorder,
        borrow,
      );
      const uploadedMask = this.maskPreparation.encodeChannel(
        renderedMask,
        configuration.maskChannel,
        recorder,
        borrow,
      );
      const masks = this.maskPreparation.encode(
        imageTexture,
        uploadedMask,
        configuration,
        options?.temporal ?? null,
        recorder,
        borrow,
      );

      output =
        options?.providedOutput ?? this.backend.createStandaloneTexture(width, height, 'rgba16float');
      maskCopy = this.backend.createStandaloneTexture(width, height, 'r32float');
      recorder.bilinearScale(masks.alpha, maskCopy);

      foreground = configuration.outputsForeground
        ? this.backend.createStandaloneTexture(width, height, 'rgba16float')
        : null;

      const tintStrength = resolveEdgeTint(configuration);
      const estimatedColors =
        tintStrength > 0.0 ? borrow(width, height, 'rgba16float') : foreground;

      if (configuration.colorEstimation.kind === 'consistent') {
        this.consistentColors.encode(
          imageTexture,
          masks,
          output,
          estimatedColors,
          configuration.colorEstimation.protectsSubject,
          recorder,
          borrow,
        );
      } else {
        this.encodeBlurFusion(
          imageTexture,
          masks,
          output,
          estimatedColors,
          configuration,
          recorder,
          borrow,
        );
      }

      if (tintStrength > 0.0 && estimatedColors !== null) {
        this.edgeTint.encode(
          imageTexture,
          masks,
          estimatedColors,
          output,
          foreground,
          tintStrength,
          resolveEdgeTintBand(Math.min(width, height)),
          recorder,
          borrow,
        );
      }

      return {
        output,
        mask: maskCopy,
        foreground,
        borrowedTextures: borrowed,
      };
    } catch (error) {
      this.backend.checkInTextures(borrowed);
      if (output && !options?.providedOutput) {
        output.destroy();
      }
      maskCopy?.destroy();
      foreground?.destroy();
      throw error;
    }
  }

  private encodeBlurFusion(
    image: GpuTextureHandle,
    masks: PreparedMasks,
    output: GpuTextureHandle,
    foreground: GpuTextureHandle | null,
    configuration: MatteConfiguration,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): void {
    const width = image.width;
    const height = image.height;
    const mask = masks.colors;
    const colorExponent = resolveColorMaskExponent(configuration);
    const scale = resolveLargePassScale(configuration);
    const largeWidth = Math.max(1, Math.round(width * scale));
    const largeHeight = Math.max(1, Math.round(height * scale));
    const isReduced = largeWidth !== width || largeHeight !== height;

    const fullLargeKernel = resolveLargeKernelSize(configuration, Math.min(width, height));
    const largeKernel = isReduced
      ? resolveOddKernelSize(Math.round(fullLargeKernel * scale), 3)
      : fullLargeKernel;

    let largeImage = image;
    let largeMask = mask;
    if (isReduced) {
      largeImage = borrow(largeWidth, largeHeight, 'rgba16float');
      largeMask = borrow(largeWidth, largeHeight, 'r32float');
      recorder.bilinearScale(image, largeImage);
      recorder.bilinearScale(mask, largeMask);
    }

    const weightedForeground = borrow(largeWidth, largeHeight, 'rgba16float');
    const weightedBackground = borrow(largeWidth, largeHeight, 'rgba16float');
    const exponentUniform = new Float32Array([colorExponent, 0.0, 0.0, 0.0]);
    recorder.dispatch(
      'packInitial',
      [largeImage, largeMask],
      [weightedForeground, weightedBackground],
      largeWidth,
      largeHeight,
      exponentUniform,
    );

    const blurredForeground = borrow(largeWidth, largeHeight, 'rgba16float');
    const blurredBackground = borrow(largeWidth, largeHeight, 'rgba16float');
    recorder.boxBlur(weightedForeground, blurredForeground, largeKernel, 'zero', borrow);
    recorder.boxBlur(weightedBackground, blurredBackground, largeKernel, 'zero', borrow);

    let fullBlurredForeground = blurredForeground;
    let fullBlurredBackground = blurredBackground;
    if (isReduced) {
      fullBlurredForeground = borrow(width, height, 'rgba16float');
      fullBlurredBackground = borrow(width, height, 'rgba16float');
      recorder.bilinearScale(blurredForeground, fullBlurredForeground);
      recorder.bilinearScale(blurredBackground, fullBlurredBackground);
    }

    const packedForeground = isReduced
      ? borrow(width, height, 'rgba16float')
      : weightedForeground;
    const packedBackground = isReduced
      ? borrow(width, height, 'rgba16float')
      : weightedBackground;
    recorder.dispatch(
      'fuseAndPack',
      [image, mask, fullBlurredForeground, fullBlurredBackground],
      [packedForeground, packedBackground],
      width,
      height,
      exponentUniform,
    );

    const smallKernel = resolveSmallKernelSize(configuration);
    recorder.boxBlur(packedForeground, fullBlurredForeground, smallKernel, 'zero', borrow);
    recorder.boxBlur(packedBackground, fullBlurredBackground, smallKernel, 'zero', borrow);

    const readTextures = [
      image,
      mask,
      fullBlurredForeground,
      fullBlurredBackground,
      masks.alpha,
    ];
    const writeTextures = foreground !== null ? [output, foreground] : [output];
    const kernel = foreground !== null ? 'fuseAndCompositeWithForeground' : 'fuseAndComposite';
    recorder.dispatch(kernel, readTextures, writeTextures, width, height, exponentUniform);
  }
}
