import { bytesPerPixel } from '../backend.js';
import type { GpuPixelFormat, GpuTextureHandle } from '../backend.js';
import { PullPushFill } from '../pullPushFill.js';

export type TextureFactory = (
  width: number,
  height: number,
  format: GpuPixelFormat,
) => GpuTextureHandle;

function poolKey(width: number, height: number, format: GpuPixelFormat): string {
  return `${width}x${height}:${format}`;
}

function textureBytes(texture: GpuTextureHandle): number {
  return texture.width * texture.height * bytesPerPixel(texture.format);
}

/**
 * Reuses intermediate GPU textures by width, height, and pixel format.
 * On `checkIn`, retains only the sizes, formats, and counts used by the just-finished refinement
 * and destroys any evicted textures so idle GPU memory never grows across resolutions.
 */
export class TexturePool {
  private readonly factory: TextureFactory;
  private available = new Map<string, GpuTextureHandle[]>();
  private totalAllocations = 0;

  constructor(factory: TextureFactory) {
    this.factory = factory;
  }

  /** Cumulative number of textures created by this pool. */
  get allocationCount(): number {
    return this.totalAllocations;
  }

  /** Total bytes of idle textures currently waiting in the pool. */
  get availableBytes(): number {
    let total = 0;
    for (const bucket of this.available.values()) {
      for (const texture of bucket) {
        total += textureBytes(texture);
      }
    }
    return total;
  }

  /** Bytes of pooled textures reusable for a `width x height` refinement (including pyramid and reduction sizes). */
  reusableBytes(width: number, height: number): number {
    const sizes = new Set<string>([`${width}x${height}`, `1x${height}`, '1x1']);
    for (const level of PullPushFill.levelSizes(width, height)) {
      sizes.add(`${level.width}x${level.height}`);
    }
    let total = 0;
    for (const bucket of this.available.values()) {
      for (const texture of bucket) {
        if (sizes.has(`${texture.width}x${texture.height}`)) {
          total += textureBytes(texture);
        }
      }
    }
    return total;
  }

  /** Borrows a texture matching size and format, allocating a new one if none is idle. */
  checkOut(width: number, height: number, format: GpuPixelFormat): GpuTextureHandle {
    const key = poolKey(width, height, format);
    const bucket = this.available.get(key);
    const reused = bucket?.pop();
    if (reused) {
      if (bucket && bucket.length === 0) {
        this.available.delete(key);
      }
      return reused;
    }
    this.totalAllocations += 1;
    return this.factory(width, height, format);
  }

  /**
   * Returns textures of one refinement and retains only what that refinement used:
   * for each size and format, at most as many textures as were returned, destroying
   * any leftover textures from previous sizes or heavier configurations.
   */
  checkIn(textures: readonly GpuTextureHandle[]): void {
    const returnedCounts = new Map<string, number>();
    for (const texture of textures) {
      const key = poolKey(texture.width, texture.height, texture.format);
      let bucket = this.available.get(key);
      if (!bucket) {
        bucket = [];
        this.available.set(key, bucket);
      }
      bucket.push(texture);
      returnedCounts.set(key, (returnedCounts.get(key) ?? 0) + 1);
    }

    const kept = new Map<string, GpuTextureHandle[]>();
    for (const [key, bucket] of this.available.entries()) {
      const keepCount = returnedCounts.get(key) ?? 0;
      if (keepCount === 0) {
        for (const texture of bucket) {
          texture.destroy();
        }
        continue;
      }
      if (bucket.length > keepCount) {
        const excess = bucket.slice(0, bucket.length - keepCount);
        for (const texture of excess) {
          texture.destroy();
        }
        kept.set(key, bucket.slice(bucket.length - keepCount));
      } else {
        kept.set(key, bucket);
      }
    }
    this.available = kept;
  }

  /** Destroys and releases all idle pooled textures. */
  purge(): void {
    for (const bucket of this.available.values()) {
      for (const texture of bucket) {
        texture.destroy();
      }
    }
    this.available.clear();
  }
}
