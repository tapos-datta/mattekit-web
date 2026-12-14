import type { AlphaFormat } from './configuration.js';
import type { GpuBackend, GpuTextureHandle } from './engine/backend.js';
import { encodeStraightRgbaToPng } from './engine/webgpu/pngEncoder.js';
import { MatteError } from './errors.js';
import type { MatteColorSpace, MatteResult } from './types.js';

/** Concrete `MatteResult` backed by standalone GPU textures. */
export class GpuMatteResult implements MatteResult {
  readonly width: number;
  readonly height: number;
  readonly alphaFormat: AlphaFormat;
  readonly colorSpace: MatteColorSpace;

  private readonly backend: GpuBackend;
  private readonly outputTexture: GpuTextureHandle;
  private readonly maskTexture: GpuTextureHandle;
  private readonly foregroundTexture: GpuTextureHandle | null;
  private disposed = false;

  constructor(
    backend: GpuBackend,
    outputTexture: GpuTextureHandle,
    maskTexture: GpuTextureHandle,
    foregroundTexture: GpuTextureHandle | null,
    alphaFormat: AlphaFormat,
    colorSpace: MatteColorSpace,
  ) {
    this.backend = backend;
    this.outputTexture = outputTexture;
    this.maskTexture = maskTexture;
    this.foregroundTexture = foregroundTexture;
    this.width = outputTexture.width;
    this.height = outputTexture.height;
    this.alphaFormat = alphaFormat;
    this.colorSpace = colorSpace;
  }

  private assertUsable(): void {
    if (this.disposed) {
      throw MatteError.disposed('MatteResult');
    }
    this.backend.assertReady();
  }

  async toImageData(): Promise<ImageData> {
    this.assertUsable();
    return this.backend.readLinearRgbaAsSrgbImageData(
      this.outputTexture,
      this.alphaFormat,
      true,
      this.colorSpace,
    );
  }

  async toMaskImageData(): Promise<ImageData> {
    this.assertUsable();
    return this.backend.readScalarMaskAsImageData(this.maskTexture);
  }

  async toForegroundImageData(): Promise<ImageData | null> {
    this.assertUsable();
    if (this.foregroundTexture === null) {
      return null;
    }
    return this.backend.readLinearRgbaAsSrgbImageData(
      this.foregroundTexture,
      'straight',
      false,
      this.colorSpace,
    );
  }

  async toPngBlob(): Promise<Blob> {
    this.assertUsable();
    const straight = await this.backend.readLinearRgbaAsSrgbImageData(
      this.outputTexture,
      'straight',
      true,
      this.colorSpace,
    );
    const pngBytes = await encodeStraightRgbaToPng(straight.data, this.width, this.height);
    const copy = new Uint8Array(pngBytes.byteLength);
    copy.set(pngBytes);
    return new Blob([copy], { type: 'image/png' });
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.outputTexture.destroy();
    this.maskTexture.destroy();
    this.foregroundTexture?.destroy();
  }
}
