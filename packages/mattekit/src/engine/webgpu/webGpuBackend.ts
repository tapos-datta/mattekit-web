import type { AlphaFormat } from '../../configuration.js';
import { MatteError } from '../../errors.js';
import type { GpuAllocationStats, MatteColorSpace, MatteImageInput } from '../../types.js';
import type {
  BoxBlurBorderMode,
  GpuBackend,
  GpuCommandRecorder,
  GpuPixelFormat,
  GpuTextureHandle,
  MorphologyOperation,
  ReductionOperation,
  TextureBorrower,
} from '../backend.js';
import {
  EXPORT_IMAGE_WGSL,
  EXPORT_MASK_WGSL,
  INGEST_IMAGE_WGSL,
} from './colorShaders.js';
import {
  createBilinearScaleWgsl,
  createBoxBlurWgsl,
  createGaussianBlurWgsl,
  createMorphologyWgsl,
  createReduceColumnWgsl,
  createReduceRowWgsl,
} from './filterShaders.js';
import { MATTE_SHADERS } from './matteShaders.js';
import { TexturePool } from './texturePool.js';

const UNIFORM_SLOT_ALIGNMENT = 256;
const UNIFORM_SLAB_SLOTS = 256;

interface WebGpuTextureHandle extends GpuTextureHandle {
  readonly gpuTexture: GPUTexture;
  readonly view: GPUTextureView;
}

function asWebGpuTexture(handle: GpuTextureHandle): WebGpuTextureHandle {
  return handle as WebGpuTextureHandle;
}

export function getInputDimensions(input: MatteImageInput): { width: number; height: number } {
  if ('displayWidth' in input && 'displayHeight' in input) {
    return { width: input.displayWidth, height: input.displayHeight };
  }
  if ('naturalWidth' in input && 'naturalHeight' in input) {
    return {
      width: input.naturalWidth || input.width,
      height: input.naturalHeight || input.height,
    };
  }
  return { width: input.width, height: input.height };
}

export function isImageData(input: MatteImageInput): input is ImageData {
  return (
    (typeof ImageData !== 'undefined' && input instanceof ImageData) ||
    ('data' in input &&
      input.data instanceof Uint8ClampedArray &&
      'width' in input &&
      'height' in input)
  );
}

class WebGpuCommandRecorder implements GpuCommandRecorder {
  readonly encoder: GPUCommandEncoder;
  readonly transientTextures: GPUTexture[] = [];
  readonly uniformBytes: Uint8Array;
  private readonly intermediates = new Map<string, GpuTextureHandle>();
  private nextUniformSlot = 0;
  private readonly backend: WebGpuBackend;

  constructor(backend: WebGpuBackend) {
    this.backend = backend;
    this.encoder = backend.device.createCommandEncoder();
    this.uniformBytes = new Uint8Array(UNIFORM_SLAB_SLOTS * UNIFORM_SLOT_ALIGNMENT);
  }

  get usedUniformBytes(): number {
    return this.nextUniformSlot * UNIFORM_SLOT_ALIGNMENT;
  }

  dispatch(
    kernelName: string,
    readTextures: readonly GpuTextureHandle[],
    writeTextures: readonly GpuTextureHandle[],
    width: number,
    height: number,
    uniforms?: Float32Array,
  ): void {
    const pipeline = this.backend.getPipeline(kernelName);
    this.encodeComputePass(
      pipeline,
      readTextures,
      writeTextures,
      Math.ceil(width / 16),
      Math.ceil(height / 16),
      uniforms,
    );
  }

  dispatchCustom(
    pipeline: GPUComputePipeline,
    readTextures: readonly GpuTextureHandle[],
    writeTextures: readonly GpuTextureHandle[],
    workgroupsX: number,
    workgroupsY: number,
    uniforms?: Float32Array,
  ): void {
    this.encodeComputePass(
      pipeline,
      readTextures,
      writeTextures,
      workgroupsX,
      workgroupsY,
      uniforms,
    );
  }

  private encodeComputePass(
    pipeline: GPUComputePipeline,
    readTextures: readonly GpuTextureHandle[],
    writeTextures: readonly GpuTextureHandle[],
    workgroupsX: number,
    workgroupsY: number,
    uniforms?: Float32Array,
  ): void {
    const entries: GPUBindGroupEntry[] = [];
    let binding = 0;
    for (const tex of readTextures) {
      entries.push({ binding, resource: asWebGpuTexture(tex).view });
      binding += 1;
    }
    for (const tex of writeTextures) {
      entries.push({ binding, resource: asWebGpuTexture(tex).view });
      binding += 1;
    }
    if (uniforms) {
      if (this.nextUniformSlot >= UNIFORM_SLAB_SLOTS) {
        throw MatteError.gpuExecutionFailed('Uniform buffer slot capacity exceeded.');
      }
      const offset = this.nextUniformSlot * UNIFORM_SLOT_ALIGNMENT;
      this.nextUniformSlot += 1;
      const srcBytes = new Uint8Array(uniforms.buffer, uniforms.byteOffset, uniforms.byteLength);
      this.uniformBytes.set(srcBytes, offset);
      const size = Math.max(16, Math.ceil(uniforms.byteLength / 16) * 16);
      entries.push({
        binding,
        resource: { buffer: this.backend.uniformSlab, offset, size },
      });
    }

    const bindGroup = this.backend.device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries,
    });
    const pass = this.encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(workgroupsX, workgroupsY, 1);
    pass.end();
  }

  /**
   * Texture between the two passes of a separable filter. Passes of one command buffer run in order,
   * so all filters of the same size and format can share one texture.
   */
  private borrowIntermediate(
    destination: GpuTextureHandle,
    borrow: TextureBorrower,
  ): GpuTextureHandle {
    const { width, height, format } = destination;
    const key = `${width}x${height}:${format}`;
    const existing = this.intermediates.get(key);
    if (existing) {
      return existing;
    }
    const intermediate = borrow(width, height, format);
    this.intermediates.set(key, intermediate);
    return intermediate;
  }

  boxBlur(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    kernelSize: number,
    borderMode: BoxBlurBorderMode,
    borrow: TextureBorrower,
  ): void {
    const radius = Math.floor(kernelSize / 2);
    const clampFlag = borderMode === 'clamp' ? 1.0 : 0.0;
    const intermediate = this.borrowIntermediate(destination, borrow);
    const pipeline = this.backend.getFilterPipeline('boxBlur', destination.format);
    const wgX = Math.ceil(destination.width / 16);
    const wgY = Math.ceil(destination.height / 16);
    this.dispatchCustom(
      pipeline,
      [source],
      [intermediate],
      wgX,
      wgY,
      new Float32Array([0.0, radius, clampFlag, 0.0]),
    );
    this.dispatchCustom(
      pipeline,
      [intermediate],
      [destination],
      wgX,
      wgY,
      new Float32Array([1.0, radius, clampFlag, 0.0]),
    );
  }

  gaussianBlur(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    sigma: number,
    borrow: TextureBorrower,
  ): void {
    const radius = Math.max(1, Math.ceil(4.0 * sigma));
    const intermediate = this.borrowIntermediate(destination, borrow);
    const pipeline = this.backend.getFilterPipeline('gaussianBlur', destination.format);
    const wgX = Math.ceil(destination.width / 16);
    const wgY = Math.ceil(destination.height / 16);
    this.dispatchCustom(
      pipeline,
      [source],
      [intermediate],
      wgX,
      wgY,
      new Float32Array([0.0, sigma, radius, 0.0]),
    );
    this.dispatchCustom(
      pipeline,
      [intermediate],
      [destination],
      wgX,
      wgY,
      new Float32Array([1.0, sigma, radius, 0.0]),
    );
  }

  morphology(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    kernelSize: number,
    operation: MorphologyOperation,
    borrow: TextureBorrower,
  ): void {
    const radius = Math.floor(kernelSize / 2);
    const isMaxFlag = operation === 'max' ? 1.0 : 0.0;
    const intermediate = this.borrowIntermediate(destination, borrow);
    const pipeline = this.backend.getFilterPipeline('morphology', destination.format);
    const wgX = Math.ceil(destination.width / 16);
    const wgY = Math.ceil(destination.height / 16);
    this.dispatchCustom(
      pipeline,
      [source],
      [intermediate],
      wgX,
      wgY,
      new Float32Array([0.0, radius, isMaxFlag, 0.0]),
    );
    this.dispatchCustom(
      pipeline,
      [intermediate],
      [destination],
      wgX,
      wgY,
      new Float32Array([1.0, radius, isMaxFlag, 0.0]),
    );
  }

  bilinearScale(source: GpuTextureHandle, destination: GpuTextureHandle): void {
    const pipeline = this.backend.getFilterPipeline('bilinearScale', destination.format);
    this.dispatchCustom(
      pipeline,
      [source],
      [destination],
      Math.ceil(destination.width / 16),
      Math.ceil(destination.height / 16),
    );
  }

  reduce2D(
    source: GpuTextureHandle,
    destination: GpuTextureHandle,
    operation: ReductionOperation,
    borrow: TextureBorrower,
  ): void {
    const isMeanFlag = operation === 'mean' ? 1.0 : 0.0;
    const rowReduced = borrow(1, source.height, destination.format);
    const rowPipeline = this.backend.getFilterPipeline('reduceRow', destination.format);
    const colPipeline = this.backend.getFilterPipeline('reduceColumn', destination.format);
    this.dispatchCustom(
      rowPipeline,
      [source],
      [rowReduced],
      1,
      Math.ceil(source.height / 64),
      new Float32Array([isMeanFlag, 0.0, 0.0, 0.0]),
    );
    this.dispatchCustom(
      colPipeline,
      [rowReduced],
      [destination],
      1,
      1,
      new Float32Array([isMeanFlag, 0.0, 0.0, 0.0]),
    );
  }

  cleanupTransients(): void {
    for (const texture of this.transientTextures) {
      texture.destroy();
    }
    this.transientTextures.length = 0;
  }
}

type FilterKind =
  | 'boxBlur'
  | 'gaussianBlur'
  | 'morphology'
  | 'bilinearScale'
  | 'reduceRow'
  | 'reduceColumn';

/** WebGPU implementation of `GpuBackend` with error scopes, device-loss tracking, async pipeline pre-warming, and full allocation accounting. */
export class WebGpuBackend implements GpuBackend {
  readonly device: GPUDevice;
  readonly maximumTextureSide: number;
  readonly maximumTextureBytes: number;
  readonly uniformSlab: GPUBuffer;
  private readonly ownsDevice: boolean;
  private readonly pool: TexturePool;
  private readonly pipelines = new Map<string, GPUComputePipeline>();
  private disposed = false;
  private deviceLostMessage: string | null = null;
  private standaloneTextureAllocations = 0;
  private transientTextureAllocations = 0;
  private bufferAllocations = 0;

  private constructor(device: GPUDevice, ownsDevice: boolean) {
    this.device = device;
    this.ownsDevice = ownsDevice;
    this.maximumTextureSide = device.limits.maxTextureDimension2D;
    this.maximumTextureBytes = device.limits.maxBufferSize;
    this.pool = new TexturePool((width, height, format) =>
      this.allocateTexture(width, height, format, false, 'pooled'),
    );
    this.uniformSlab = this.createTrackedBuffer({
      size: UNIFORM_SLAB_SLOTS * UNIFORM_SLOT_ALIGNMENT,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    });
    void device.lost.then((info) => {
      if (!this.disposed) {
        this.deviceLostMessage = info.message || info.reason || 'unknown reason';
      }
    });
  }

  static async create(existingDevice?: GPUDevice): Promise<WebGpuBackend> {
    let device: GPUDevice;
    let ownsDevice: boolean;
    if (existingDevice) {
      device = existingDevice;
      ownsDevice = false;
    } else {
      if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
        throw MatteError.webgpuUnavailable();
      }
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        throw MatteError.webgpuUnavailable('No compatible WebGPU adapter was found.');
      }
      // Chromium clears a new texture through one buffer. With the default 256 MB buffer limit, a large
      // photo loses the device instead of failing with an error.
      device = await adapter.requestDevice({
        requiredLimits: { maxBufferSize: adapter.limits.maxBufferSize },
      });
      ownsDevice = true;
    }

    const backend = new WebGpuBackend(device, ownsDevice);
    await backend.prewarmPipelines();
    return backend;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get textureAllocationCount(): number {
    return this.pool.allocationCount;
  }

  get pooledTextureBytes(): number {
    return this.pool.availableBytes;
  }

  get allocationStats(): GpuAllocationStats {
    const pooledTextures = this.pool.allocationCount;
    const standaloneTextures = this.standaloneTextureAllocations;
    const transientTextures = this.transientTextureAllocations;
    const buffers = this.bufferAllocations;
    return {
      pooledTextures,
      standaloneTextures,
      transientTextures,
      buffers,
      total: pooledTextures + standaloneTextures + transientTextures + buffers,
    };
  }

  assertReady(): void {
    if (this.disposed) {
      throw MatteError.disposed('MatteProcessor');
    }
    if (this.deviceLostMessage !== null) {
      throw MatteError.deviceLost(this.deviceLostMessage);
    }
  }

  reusableTextureBytes(width: number, height: number): number {
    return this.pool.reusableBytes(width, height);
  }

  checkOutTexture(width: number, height: number, format: GpuPixelFormat): GpuTextureHandle {
    this.assertReady();
    return this.pool.checkOut(width, height, format);
  }

  checkInTextures(textures: readonly GpuTextureHandle[]): void {
    this.pool.checkIn(textures);
  }

  createStandaloneTexture(width: number, height: number, format: GpuPixelFormat): GpuTextureHandle {
    this.assertReady();
    return this.allocateTexture(width, height, format, true, 'standalone');
  }

  private createTrackedBuffer(descriptor: GPUBufferDescriptor): GPUBuffer {
    this.bufferAllocations += 1;
    return this.device.createBuffer(descriptor);
  }

  private allocateTexture(
    width: number,
    height: number,
    format: GpuPixelFormat,
    forReadback: boolean,
    category: 'pooled' | 'standalone' | 'transient',
  ): WebGpuTextureHandle {
    if (category === 'standalone') {
      this.standaloneTextureAllocations += 1;
    } else if (category === 'transient') {
      this.transientTextureAllocations += 1;
    }
    let usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    if (format === 'rgba8unorm') {
      usage |=
        GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT;
    }
    if (forReadback) {
      usage |= GPUTextureUsage.COPY_SRC;
    }
    const gpuTexture = this.device.createTexture({
      size: { width, height },
      format,
      usage,
    });
    const view = gpuTexture.createView();
    return {
      width,
      height,
      format,
      gpuTexture,
      view,
      destroy: () => gpuTexture.destroy(),
    };
  }

  private async uploadInputToRgba8(
    input: MatteImageInput,
    options: { readonly rawStoredValues: boolean; readonly colorSpace: MatteColorSpace },
  ): Promise<WebGpuTextureHandle> {
    const { width, height } = getInputDimensions(input);
    const texture = this.allocateTexture(width, height, 'rgba8unorm', false, 'transient');

    if (isImageData(input)) {
      this.device.queue.writeTexture(
        { texture: texture.gpuTexture },
        input.data.buffer,
        { offset: input.data.byteOffset, bytesPerRow: width * 4, rowsPerImage: height },
        { width, height },
      );
      return texture;
    }

    if (options.rawStoredValues) {
      // Decode raw stored channel bytes with no color-space conversion and no alpha premultiplication.
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await createImageBitmap(input, {
          colorSpaceConversion: 'none',
          premultiplyAlpha: 'none',
        });
        this.device.queue.copyExternalImageToTexture(
          { source: bitmap },
          { texture: texture.gpuTexture, premultipliedAlpha: false },
          { width: bitmap.width, height: bitmap.height },
        );
        return texture;
      } catch (error) {
        texture.destroy();
        throw MatteError.invalidMask(
          `Failed to decode raw mask values: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        bitmap?.close();
      }
    }

    if (typeof HTMLImageElement !== 'undefined' && input instanceof HTMLImageElement) {
      let bitmap: ImageBitmap | null = null;
      try {
        bitmap = await createImageBitmap(input, { premultiplyAlpha: 'none' });
        this.device.queue.copyExternalImageToTexture(
          { source: bitmap },
          {
            texture: texture.gpuTexture,
            colorSpace: options.colorSpace,
            premultipliedAlpha: false,
          },
          { width: bitmap.width, height: bitmap.height },
        );
        return texture;
      } catch (error) {
        texture.destroy();
        throw MatteError.invalidImage(
          `Failed to decode HTMLImageElement: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        bitmap?.close();
      }
    }

    this.device.queue.copyExternalImageToTexture(
      { source: input },
      {
        texture: texture.gpuTexture,
        colorSpace: options.colorSpace,
        premultipliedAlpha: false,
      },
      { width, height },
    );
    return texture;
  }

  async uploadLinearImage(
    input: MatteImageInput,
    colorSpace: MatteColorSpace,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): Promise<GpuTextureHandle> {
    this.assertReady();
    const webRecorder = recorder as WebGpuCommandRecorder;
    const uploaded = await this.uploadInputToRgba8(input, {
      rawStoredValues: false,
      colorSpace,
    });
    webRecorder.transientTextures.push(uploaded.gpuTexture);
    const linear = borrow(uploaded.width, uploaded.height, 'rgba16float');
    const pipeline = this.getPipelineByKey('__ingestImage');
    webRecorder.dispatchCustom(
      pipeline,
      [uploaded],
      [linear],
      Math.ceil(uploaded.width / 16),
      Math.ceil(uploaded.height / 16),
      new Float32Array([colorSpace === 'srgb' ? 1.0 : 0.0, 0.0, 0.0, 0.0]),
    );
    return linear;
  }

  async uploadRawMask(
    input: MatteImageInput,
    targetWidth: number,
    targetHeight: number,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): Promise<GpuTextureHandle> {
    this.assertReady();
    const webRecorder = recorder as WebGpuCommandRecorder;
    const uploaded = await this.uploadInputToRgba8(input, {
      rawStoredValues: true,
      colorSpace: 'srgb',
    });
    webRecorder.transientTextures.push(uploaded.gpuTexture);
    const rendered = borrow(targetWidth, targetHeight, 'rgba16float');
    webRecorder.dispatchCustom(
      this.getPipelineByKey('__ingestMask'),
      [uploaded],
      [rendered],
      Math.ceil(targetWidth / 16),
      Math.ceil(targetHeight / 16),
    );
    return rendered;
  }

  beginCommands(): GpuCommandRecorder {
    this.assertReady();
    this.device.pushErrorScope('out-of-memory');
    this.device.pushErrorScope('validation');
    this.device.pushErrorScope('internal');
    return new WebGpuCommandRecorder(this);
  }

  async submitCommands(recorder: GpuCommandRecorder): Promise<void> {
    const webRecorder = recorder as WebGpuCommandRecorder;
    try {
      this.assertReady();
      if (webRecorder.usedUniformBytes > 0) {
        this.device.queue.writeBuffer(
          this.uniformSlab,
          0,
          webRecorder.uniformBytes.buffer,
          webRecorder.uniformBytes.byteOffset,
          webRecorder.usedUniformBytes,
        );
      }
      this.device.queue.submit([webRecorder.encoder.finish()]);
      await this.device.queue.onSubmittedWorkDone();
      await this.popErrorScopes('execution');
      this.assertReady();
    } catch (error) {
      // Ensure scopes are always balanced if an error happened before popErrorScopes.
      if (error instanceof MatteError) {
        throw error;
      }
      throw MatteError.gpuExecutionFailed(
        error instanceof Error ? error.message : String(error),
        error,
      );
    } finally {
      webRecorder.cleanupTransients();
    }
  }

  async readLinearRgbaAsSrgbImageData(
    texture: GpuTextureHandle,
    alphaFormat: AlphaFormat,
    sourceIsPremultiplied: boolean,
    colorSpace: MatteColorSpace,
  ): Promise<ImageData> {
    this.assertReady();
    const exportTex = this.allocateTexture(
      texture.width,
      texture.height,
      'rgba8unorm',
      true,
      'transient',
    );
    const recorder = this.beginCommands() as WebGpuCommandRecorder;
    const pipeline = this.getPipelineByKey('__exportImage');
    recorder.dispatchCustom(
      pipeline,
      [texture],
      [exportTex],
      Math.ceil(texture.width / 16),
      Math.ceil(texture.height / 16),
      new Float32Array([
        alphaFormat === 'premultiplied' ? 1.0 : 0.0,
        sourceIsPremultiplied ? 1.0 : 0.0,
        colorSpace === 'srgb' ? 1.0 : 0.0,
        0.0,
      ]),
    );
    return this.readbackRgba8Texture(exportTex, recorder, colorSpace);
  }

  async readScalarMaskAsImageData(texture: GpuTextureHandle): Promise<ImageData> {
    this.assertReady();
    const exportTex = this.allocateTexture(
      texture.width,
      texture.height,
      'rgba8unorm',
      true,
      'transient',
    );
    const recorder = this.beginCommands() as WebGpuCommandRecorder;
    const pipeline = this.getPipelineByKey('__exportMask');
    recorder.dispatchCustom(
      pipeline,
      [texture],
      [exportTex],
      Math.ceil(texture.width / 16),
      Math.ceil(texture.height / 16),
    );
    return this.readbackRgba8Texture(exportTex, recorder, 'srgb');
  }

  private async readbackRgba8Texture(
    rgba8Tex: WebGpuTextureHandle,
    recorder: WebGpuCommandRecorder,
    colorSpace: MatteColorSpace,
  ): Promise<ImageData> {
    const bytesPerRow = Math.ceil((rgba8Tex.width * 4) / 256) * 256;
    const bufferSize = bytesPerRow * rgba8Tex.height;
    const stagingBuffer = this.createTrackedBuffer({
      size: bufferSize,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    recorder.encoder.copyTextureToBuffer(
      { texture: rgba8Tex.gpuTexture },
      { buffer: stagingBuffer, bytesPerRow, rowsPerImage: rgba8Tex.height },
      { width: rgba8Tex.width, height: rgba8Tex.height },
    );

    try {
      if (recorder.usedUniformBytes > 0) {
        this.device.queue.writeBuffer(
          this.uniformSlab,
          0,
          recorder.uniformBytes.buffer,
          recorder.uniformBytes.byteOffset,
          recorder.usedUniformBytes,
        );
      }
      this.device.queue.submit([recorder.encoder.finish()]);
      await this.popErrorScopes('execution');
      await stagingBuffer.mapAsync(GPUMapMode.READ);
      const mapped = new Uint8Array(stagingBuffer.getMappedRange());
      const pixels = new Uint8ClampedArray(rgba8Tex.width * rgba8Tex.height * 4);
      const rowBytes = rgba8Tex.width * 4;
      for (let y = 0; y < rgba8Tex.height; y += 1) {
        pixels.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + rowBytes), y * rowBytes);
      }
      stagingBuffer.unmap();
      return new ImageData(pixels, rgba8Tex.width, rgba8Tex.height, { colorSpace });
    } catch (error) {
      if (error instanceof MatteError) {
        throw error;
      }
      throw MatteError.outputCreationFailed(
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      stagingBuffer.destroy();
      rgba8Tex.destroy();
      recorder.cleanupTransients();
    }
  }

  private async popErrorScopes(phase: 'compilation' | 'execution'): Promise<void> {
    const [internalError, validationError, oomError] = await Promise.all([
      this.device.popErrorScope(),
      this.device.popErrorScope(),
      this.device.popErrorScope(),
    ]);
    if (oomError) {
      throw MatteError.insufficientMemory(0, null);
    }
    if (validationError) {
      throw phase === 'compilation'
        ? MatteError.shaderCompilationFailed(validationError.message)
        : MatteError.gpuExecutionFailed(validationError.message);
    }
    if (internalError) {
      throw MatteError.gpuExecutionFailed(internalError.message);
    }
  }

  private async prewarmPipelines(): Promise<void> {
    const entries: Array<[string, string]> = [
      ['__ingestImage', INGEST_IMAGE_WGSL],
      ['__ingestMask', createBilinearScaleWgsl('rgba16float', { flipsRows: true })],
      ['__exportImage', EXPORT_IMAGE_WGSL],
      ['__exportMask', EXPORT_MASK_WGSL],
      ...Object.entries(MATTE_SHADERS),
      ['__filter:boxBlur:rgba16float', createBoxBlurWgsl('rgba16float')],
      ['__filter:boxBlur:r32float', createBoxBlurWgsl('r32float')],
      ['__filter:boxBlur:rgba32float', createBoxBlurWgsl('rgba32float')],
      ['__filter:gaussianBlur:r32float', createGaussianBlurWgsl('r32float')],
      ['__filter:morphology:r32float', createMorphologyWgsl('r32float')],
      ['__filter:bilinearScale:rgba16float', createBilinearScaleWgsl('rgba16float')],
      ['__filter:bilinearScale:r32float', createBilinearScaleWgsl('r32float')],
      ['__filter:reduceRow:rgba16float', createReduceRowWgsl('rgba16float')],
      ['__filter:reduceColumn:rgba16float', createReduceColumnWgsl('rgba16float')],
      ['__filter:reduceRow:rg32float', createReduceRowWgsl('rg32float')],
      ['__filter:reduceColumn:rg32float', createReduceColumnWgsl('rg32float')],
    ];

    this.device.pushErrorScope('out-of-memory');
    this.device.pushErrorScope('validation');
    this.device.pushErrorScope('internal');

    await Promise.all(
      entries.map(async ([key, code]) => {
        const module = this.device.createShaderModule({ label: key, code });
        const pipeline = await this.device.createComputePipelineAsync({
          label: key,
          layout: 'auto',
          compute: { module, entryPoint: 'main' },
        });
        this.pipelines.set(key, pipeline);
      }),
    );

    await this.popErrorScopes('compilation');
  }

  private getPipelineByKey(key: string): GPUComputePipeline {
    const pipeline = this.pipelines.get(key);
    if (!pipeline) {
      throw MatteError.shaderCompilationFailed(`Pipeline "${key}" was not initialized.`);
    }
    return pipeline;
  }

  getPipeline(kernelName: string): GPUComputePipeline {
    return this.getPipelineByKey(kernelName);
  }

  getFilterPipeline(kind: FilterKind, format: GpuPixelFormat): GPUComputePipeline {
    const key = `__filter:${kind}:${format}`;
    const existing = this.pipelines.get(key);
    if (existing) {
      return existing;
    }
    let source: string;
    switch (kind) {
      case 'boxBlur':
        source = createBoxBlurWgsl(format);
        break;
      case 'gaussianBlur':
        source = createGaussianBlurWgsl(format);
        break;
      case 'morphology':
        source = createMorphologyWgsl(format);
        break;
      case 'bilinearScale':
        source = createBilinearScaleWgsl(format);
        break;
      case 'reduceRow':
        source = createReduceRowWgsl(format);
        break;
      case 'reduceColumn':
        source = createReduceColumnWgsl(format);
        break;
    }
    const module = this.device.createShaderModule({ label: key, code: source });
    const pipeline = this.device.createComputePipeline({
      label: key,
      layout: 'auto',
      compute: { module, entryPoint: 'main' },
    });
    this.pipelines.set(key, pipeline);
    return pipeline;
  }

  purgeCaches(): void {
    this.pool.purge();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.pool.purge();
    this.uniformSlab.destroy();
    this.pipelines.clear();
    if (this.ownsDevice) {
      this.device.destroy();
    }
  }
}
