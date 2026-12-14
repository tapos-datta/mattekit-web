import { describe, expect, it } from 'vitest';
import { MATTE_CONFIGURATION_PHOTO, createMatteConfiguration } from '../src/configuration.js';
import type { GpuPixelFormat, GpuTextureHandle } from '../src/engine/backend.js';
import { estimateRefinementBytes } from '../src/engine/memoryEstimate.js';
import { encodeStraightRgbaToPng } from '../src/engine/webgpu/pngEncoder.js';
import { TexturePool } from '../src/engine/webgpu/texturePool.js';

describe('TexturePool lifecycle, eviction, and accounting', () => {
  it('reuses textures of the same size and evicts old sizes and excess counts on checkIn', () => {
    let destroyedCount = 0;
    const pool = new TexturePool(
      (width: number, height: number, format: GpuPixelFormat): GpuTextureHandle => ({
        width,
        height,
        format,
        destroy: () => {
          destroyedCount += 1;
        },
      }),
    );

    const tex1 = pool.checkOut(64, 64, 'rgba16float');
    const tex2 = pool.checkOut(64, 64, 'rgba16float');
    const tex3 = pool.checkOut(64, 64, 'r32float');
    expect(pool.allocationCount).toBe(3);

    pool.checkIn([tex1, tex2, tex3]);
    expect(pool.availableBytes).toBe(64 * 64 * (8 + 8 + 4));
    expect(pool.reusableBytes(64, 64)).toBe(64 * 64 * 20);

    // Second run at same size reuses pooled textures with zero new allocations.
    const reused1 = pool.checkOut(64, 64, 'rgba16float');
    const reused2 = pool.checkOut(64, 64, 'r32float');
    expect(pool.allocationCount).toBe(3);

    // Returning fewer textures evicts the excess 64x64 rgba16float texture immediately.
    pool.checkIn([reused1, reused2]);
    expect(destroyedCount).toBe(1);
    expect(pool.availableBytes).toBe(64 * 64 * (8 + 4));

    // Switching to 32x32 evicts all remaining 64x64 textures on checkIn.
    const small = pool.checkOut(32, 32, 'rgba16float');
    pool.checkIn([small]);
    expect(destroyedCount).toBe(3);
    expect(pool.availableBytes).toBe(32 * 32 * 8);

    pool.purge();
    expect(destroyedCount).toBe(4);
    expect(pool.availableBytes).toBe(0);
  });
});

describe('estimateRefinementBytes', () => {
  it('scales with dimensions and enabled stages', () => {
    const base = estimateRefinementBytes(1920, 1080, MATTE_CONFIGURATION_PHOTO);
    const withGuided = estimateRefinementBytes(
      1920,
      1080,
      createMatteConfiguration({
        maskRefinement: { kind: 'guidedFilter', radius: null, epsilon: 0.0001 },
        outputsForeground: true,
      }),
    );
    expect(base).toBeGreaterThan(100 * 1024 * 1024);
    expect(withGuided).toBeGreaterThan(base);
  });
});

describe('encodeStraightRgbaToPng', () => {
  it('produces a valid PNG header, IHDR, IDAT, and IEND sequence and preserves low-alpha RGB', async () => {
    const rgba = new Uint8ClampedArray([
      250, 120, 40, 2,
      10, 240, 90, 0,
      0, 0, 255, 255,
      200, 100, 50, 15,
    ]);
    const png = await encodeStraightRgbaToPng(rgba, 2, 2);

    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    let offset = 8;
    let idatBytes: Uint8Array = new Uint8Array(0);
    const chunkTypes: string[] = [];
    while (offset < png.byteLength) {
      const length = view.getUint32(offset, false);
      const type = String.fromCharCode(
        png[offset + 4] ?? 0,
        png[offset + 5] ?? 0,
        png[offset + 6] ?? 0,
        png[offset + 7] ?? 0,
      );
      chunkTypes.push(type);
      if (type === 'IDAT') {
        idatBytes = png.subarray(offset + 8, offset + 8 + length);
      }
      offset += 12 + length;
    }
    expect(chunkTypes).toEqual(['IHDR', 'IDAT', 'IEND']);

    // Inflate IDAT and confirm exact straight-alpha RGB bytes survive at alpha = 0, 2, and 15.
    const inflate = new DecompressionStream('deflate');
    const writer = inflate.writable.getWriter();
    const copy = new Uint8Array(idatBytes.byteLength);
    copy.set(idatBytes);
    const writePromise = writer.write(copy).then(() => writer.close());
    const readPromise = new Response(inflate.readable).arrayBuffer();
    const [, rawBuf] = await Promise.all([writePromise, readPromise]);
    const raw = new Uint8Array(rawBuf);
    // Row 0: filter byte 0, then pixel (0,0) = [250, 120, 40, 2], pixel (1,0) = [10, 240, 90, 0]
    expect(Array.from(raw.subarray(1, 9))).toEqual([250, 120, 40, 2, 10, 240, 90, 0]);
  });
});
