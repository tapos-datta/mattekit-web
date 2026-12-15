import { MATTE_CONFIGURATION_PHOTO, createMatteConfiguration } from './configuration.js';
import type { MatteConfiguration, MatteConfigurationInput } from './configuration.js';
import { bytesPerPixel } from './engine/backend.js';
import type { GpuBackend } from './engine/backend.js';
import { MatteEngine } from './engine/matteEngine.js';
import { DEFAULT_MAX_MEMORY_BYTES, estimateRefinementBytes } from './engine/memoryEstimate.js';
import {
  WebGpuBackend,
  getInputDimensions,
  isImageData,
} from './engine/webgpu/webGpuBackend.js';
import { MatteError, createAbortError } from './errors.js';
import { GpuMatteResult } from './result.js';
import type {
  GpuAllocationStats,
  MaskProvider,
  MatteColorSpace,
  MatteImageInput,
  MatteResult,
  RefineOptions,
} from './types.js';

declare global {
  /**
   * The public types name this WebGPU interface, but the DOM library of TypeScript does not have it yet. This
   * empty declaration merges with the complete one of `@webgpu/types` when a project uses that package.
   */
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface GPUDevice {}
}

export interface MatteProcessorOptions {
  /** Optional externally managed WebGPU device. */
  readonly device?: GPUDevice;
  /** Maximum GPU memory budget in bytes for one refinement (default 4 GB). Set `null` to disable the guard. */
  readonly maxMemoryBytes?: number | null;
}

interface QueueEntry {
  readonly resolve: () => void;
  readonly reject: (reason: unknown) => void;
  readonly signal: AbortSignal | undefined;
  readonly onAbort: (() => void) | undefined;
}

function resolveColorSpace(
  image: MatteImageInput,
  requested?: MatteColorSpace,
): MatteColorSpace {
  if (requested) {
    return requested;
  }
  if (isImageData(image) && image.colorSpace === 'display-p3') {
    return 'display-p3';
  }
  return 'srgb';
}

/**
 * Refines image cutouts on the GPU. Create one processor and reuse it so pipelines and
 * intermediate textures stay warm. Concurrent calls execute one at a time in FIFO order.
 */
export class MatteProcessor {
  private readonly engine: MatteEngine;
  private readonly maxMemoryBytes: number | null;
  private isRefining = false;
  private readonly queue: QueueEntry[] = [];
  private disposed = false;
  private activeRefinements = 0;
  private peakConcurrent = 0;

  private constructor(backend: GpuBackend, maxMemoryBytes: number | null) {
    this.engine = new MatteEngine(backend);
    this.maxMemoryBytes = maxMemoryBytes;
  }

  /** Creates a `MatteProcessor` backed by WebGPU and pre-warms compute pipelines asynchronously. */
  static async create(options?: MatteProcessorOptions): Promise<MatteProcessor> {
    const backend = await WebGpuBackend.create(options?.device);
    const maxMemoryBytes =
      options?.maxMemoryBytes !== undefined ? options.maxMemoryBytes : DEFAULT_MAX_MEMORY_BYTES;
    return new MatteProcessor(backend, maxMemoryBytes);
  }

  /** Largest number of GPU refinements that ran simultaneously (always <= 1). */
  get peakConcurrentRefinements(): number {
    return this.peakConcurrent;
  }

  /** Cumulative number of pooled GPU textures allocated by this processor. */
  get textureAllocationCount(): number {
    return this.engine.backend.textureAllocationCount;
  }

  /** Cumulative GPU allocations across pooled textures, standalone textures, transient textures, and buffers. */
  get gpuAllocationStats(): GpuAllocationStats {
    return this.engine.backend.allocationStats;
  }

  /** Bytes of idle GPU textures currently waiting in the pool. */
  get pooledTextureBytes(): number {
    return this.engine.backend.pooledTextureBytes;
  }

  /** Cleans edge colors of `image` with `mask` and attaches the mask as alpha. */
  async refine(
    image: MatteImageInput,
    mask: MatteImageInput,
    configuration: MatteConfiguration | MatteConfigurationInput = MATTE_CONFIGURATION_PHOTO,
    options?: RefineOptions,
  ): Promise<MatteResult> {
    this.assertNotDisposed();
    this.engine.backend.assertReady();
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    const imageDims = getInputDimensions(image);
    const maxSide = this.engine.backend.maximumTextureSide;
    if (
      imageDims.width <= 0 ||
      imageDims.height <= 0 ||
      imageDims.width > maxSide ||
      imageDims.height > maxSide
    ) {
      throw MatteError.invalidImage();
    }

    const maskDims = getInputDimensions(mask);
    if (maskDims.width <= 0 || maskDims.height <= 0) {
      throw MatteError.invalidMask();
    }

    const resolvedConfig = createMatteConfiguration(configuration);
    const colorSpace = resolveColorSpace(image, options?.colorSpace);

    await this.acquireTurn(options?.signal);
    try {
      this.assertNotDisposed();
      this.engine.backend.assertReady();
      if (options?.signal?.aborted) {
        throw createAbortError();
      }

      // `rgba16float` and `rg32float` are the largest full-size formats of the pipeline.
      const largestTextureBytes = imageDims.width * imageDims.height * bytesPerPixel('rgba16float');
      const maximumTextureBytes = this.engine.backend.maximumTextureBytes;
      if (largestTextureBytes > maximumTextureBytes) {
        throw MatteError.insufficientMemory(largestTextureBytes, maximumTextureBytes);
      }

      if (this.maxMemoryBytes !== null) {
        const required = estimateRefinementBytes(
          imageDims.width,
          imageDims.height,
          resolvedConfig,
        );
        const available =
          this.maxMemoryBytes +
          this.engine.backend.reusableTextureBytes(imageDims.width, imageDims.height);
        if (required > available) {
          throw MatteError.insufficientMemory(required, available);
        }
      }

      const recorder = this.engine.backend.beginCommands();
      let job;
      try {
        job = await this.engine.encodeRefinement(
          image,
          mask,
          imageDims.width,
          imageDims.height,
          resolvedConfig,
          recorder,
          { colorSpace },
        );
      } catch (error) {
        // Balance error scopes pushed by beginCommands() before rethrowing.
        await this.engine.backend.submitCommands(recorder).catch(() => undefined);
        throw error;
      }

      try {
        await this.engine.backend.submitCommands(recorder);
      } catch (error) {
        this.engine.backend.checkInTextures(job.borrowedTextures);
        job.output.destroy();
        job.mask.destroy();
        job.foreground?.destroy();
        throw error;
      }

      this.engine.backend.checkInTextures(job.borrowedTextures);

      if (options?.signal?.aborted) {
        job.output.destroy();
        job.mask.destroy();
        job.foreground?.destroy();
        throw createAbortError();
      }

      return new GpuMatteResult(
        this.engine.backend,
        job.output,
        job.mask,
        job.foreground,
        resolvedConfig.alphaFormat,
        colorSpace,
      );
    } finally {
      this.releaseTurn();
    }
  }

  /** Generates a mask using `provider`, then refines `image` with it. */
  async cutout(
    image: MatteImageInput,
    provider: MaskProvider,
    configuration?: MatteConfiguration | MatteConfigurationInput,
    options?: RefineOptions,
  ): Promise<MatteResult> {
    this.assertNotDisposed();
    if (options?.signal?.aborted) {
      throw createAbortError();
    }

    let mask: MatteImageInput;
    try {
      mask = await provider.mask(image, options);
    } catch (error) {
      if (error instanceof MatteError) {
        throw error;
      }
      if (error instanceof DOMException && error.name === 'AbortError') {
        throw error;
      }
      throw MatteError.segmentationFailed(
        error instanceof Error ? error.message : String(error),
        error,
      );
    }

    const effectiveConfig =
      configuration ?? provider.recommendedConfiguration ?? MATTE_CONFIGURATION_PHOTO;
    return this.refine(image, mask, effectiveConfig, options);
  }

  /** Releases all idle pooled GPU textures. */
  purgeCaches(): void {
    this.engine.backend.purgeCaches();
  }

  /** Destroys pooled textures and owned GPU resources; rejects queued work. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    while (this.queue.length > 0) {
      const entry = this.queue.shift();
      if (!entry) {
        continue;
      }
      if (entry.signal && entry.onAbort) {
        entry.signal.removeEventListener('abort', entry.onAbort);
      }
      entry.reject(MatteError.disposed('MatteProcessor'));
    }
    this.engine.backend.dispose();
  }

  private assertNotDisposed(): void {
    if (this.disposed) {
      throw MatteError.disposed('MatteProcessor');
    }
  }

  private acquireTurn(signal: AbortSignal | undefined): Promise<void> {
    if (!this.isRefining) {
      this.isRefining = true;
      this.activeRefinements += 1;
      this.peakConcurrent = Math.max(this.peakConcurrent, this.activeRefinements);
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      const entry: QueueEntry = {
        resolve: () => {
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
          }
          this.activeRefinements += 1;
          this.peakConcurrent = Math.max(this.peakConcurrent, this.activeRefinements);
          resolve();
        },
        reject,
        signal,
        onAbort: undefined,
      };

      const onAbort = signal
        ? () => {
            const index = this.queue.indexOf(entry);
            if (index >= 0) {
              this.queue.splice(index, 1);
              reject(createAbortError());
            }
          }
        : undefined;

      if (signal && onAbort) {
        (entry as { onAbort: (() => void) | undefined }).onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.queue.push(entry);
    });
  }

  private releaseTurn(): void {
    this.activeRefinements = Math.max(0, this.activeRefinements - 1);
    const next = this.queue.shift();
    if (next) {
      next.resolve();
    } else {
      this.isRefining = false;
    }
  }
}
