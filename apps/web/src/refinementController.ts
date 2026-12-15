import { MATTE_CONFIGURATION_PHOTO, MatteProcessor, createMatteConfiguration } from 'mattekit';
import type { MatteConfiguration, MatteConfigurationInput, MatteResult } from 'mattekit';
import { describeFailure } from './failure.js';
import type { Failure } from './failure.js';
import { haveSameAspectRatio, loadImageFile, resizeBitmap } from './imageLoader.js';
import type { ImageRole, LoadedImage } from './imageLoader.js';

/** Pixels of one finished refinement, ready to draw. */
export interface Refinement {
  readonly photo: ImageBitmap;
  readonly cutout: ImageData;
  /** Decontaminated colors, or `null` while the configuration does not ask for them. */
  readonly foreground: ImageData | null;
  readonly milliseconds: number;
}

export interface SampleFiles {
  readonly photo: File;
  readonly mask: File;
}

export type RefinementState =
  | { readonly kind: 'empty' }
  | { readonly kind: 'working' }
  | { readonly kind: 'ready'; readonly refinement: Refinement; readonly warning: string | null }
  | { readonly kind: 'failed'; readonly failure: Failure };

export type RefinementProcessor = Pick<MatteProcessor, 'refine' | 'dispose'>;

export interface RefinementControllerOptions {
  readonly onState: (state: RefinementState) => void;
  readonly createProcessor?: () => Promise<RefinementProcessor>;
}

/**
 * Owns the loaded files, the settings, and the GPU processor. Every change starts one refinement with the
 * latest inputs. A change during a refinement cancels it, so fast slider moves never build a queue.
 */
export class RefinementController {
  private readonly onState: (state: RefinementState) => void;
  private readonly createProcessor: () => Promise<RefinementProcessor>;
  private processor: RefinementProcessor;
  private currentConfiguration: MatteConfiguration = MATTE_CONFIGURATION_PHOTO;
  private images: { photo: LoadedImage | null; mask: LoadedImage | null } = {
    photo: null,
    mask: null,
  };
  private shownSampleId: string | null = null;
  private requestedSampleId: string | null = null;
  private readonly latestLoad: Record<ImageRole, number> = { photo: 0, mask: 0 };
  /** Bitmaps that a running refinement may still read. */
  private readonly retiredBitmaps: ImageBitmap[] = [];
  private result: MatteResult | null = null;
  private revision = 0;
  private abortController: AbortController | null = null;
  private resultHasForeground = false;
  private activeLoop: Promise<void> | null = null;
  private activeRestart: Promise<void> | null = null;
  private isDisposed = false;

  private constructor(
    options: RefinementControllerOptions,
    createProcessor: () => Promise<RefinementProcessor>,
    processor: RefinementProcessor,
  ) {
    this.onState = options.onState;
    this.createProcessor = createProcessor;
    this.processor = processor;
  }

  /** Rejects with a `webgpuUnavailable` error when the browser has no usable GPU adapter. */
  static async create(options: RefinementControllerOptions): Promise<RefinementController> {
    const createProcessor = options.createProcessor ?? (() => MatteProcessor.create());
    return new RefinementController(options, createProcessor, await createProcessor());
  }

  get configuration(): MatteConfiguration {
    return this.currentConfiguration;
  }

  /** A failed file does not discard the finished cutout, so it can still be exported. */
  get canExport(): boolean {
    return this.result !== null;
  }

  get photoName(): string | null {
    return this.images.photo?.name ?? null;
  }

  get maskName(): string | null {
    return this.images.mask?.name ?? null;
  }

  /** The sample that is shown or loading, or `null` after the user adds a file. */
  get sampleId(): string | null {
    return this.requestedSampleId;
  }

  /** Replaces both images. The newest choice wins, also when an older sample or file finishes later. */
  async showSample(id: string, loadFiles: () => Promise<SampleFiles>): Promise<void> {
    const photoLoad = ++this.latestLoad.photo;
    const maskLoad = ++this.latestLoad.mask;
    const isCurrent = (): boolean =>
      photoLoad === this.latestLoad.photo && maskLoad === this.latestLoad.mask && !this.isDisposed;
    this.requestedSampleId = id;

    let photo: LoadedImage;
    let mask: LoadedImage;
    try {
      const files = await loadFiles();
      [photo, mask] = await Promise.all([
        loadImageFile(files.photo, 'photo'),
        loadImageFile(files.mask, 'mask'),
      ]);
    } catch (error) {
      if (isCurrent()) {
        this.requestedSampleId = this.shownSampleId;
        this.fail(error);
      }
      return;
    }
    if (!isCurrent()) {
      photo.bitmap.close();
      mask.bitmap.close();
      return;
    }
    for (const previous of [this.images.photo, this.images.mask]) {
      if (previous) {
        this.retiredBitmaps.push(previous.bitmap);
      }
    }
    this.images = { photo, mask };
    this.shownSampleId = id;
    await this.refineLatest();
  }

  setPhoto(file: File): Promise<void> {
    return this.load(file, 'photo');
  }

  setMask(file: File): Promise<void> {
    return this.load(file, 'mask');
  }

  update(input: MatteConfigurationInput): Promise<void> {
    this.currentConfiguration = createMatteConfiguration(input, this.currentConfiguration);
    return this.refineLatest();
  }

  /**
   * Adds the foreground colors to later refinements, or leaves them out to save GPU memory. Refines at once
   * only when the colors are needed and the finished cutout does not have them.
   */
  async setForegroundNeeded(isNeeded: boolean): Promise<void> {
    this.currentConfiguration = createMatteConfiguration(
      { outputsForeground: isNeeded },
      this.currentConfiguration,
    );
    if (isNeeded && !(this.result && this.resultHasForeground)) {
      await this.refineLatest();
    }
  }

  /** Continues with a smaller copy of the photo, after the user accepts it. */
  async reducePhoto(scale: number): Promise<void> {
    const photo = this.images.photo;
    if (!photo) {
      return;
    }
    const load = ++this.latestLoad.photo;
    let bitmap: ImageBitmap;
    try {
      bitmap = await resizeBitmap(photo.bitmap, scale);
    } catch (error) {
      this.fail(error);
      return;
    }
    await this.replaceImage('photo', load, { name: photo.name, bitmap });
  }

  /** Replaces the processor after the GPU device is lost. */
  restart(): Promise<void> {
    this.activeRestart ??= this.replaceProcessor();
    return this.activeRestart;
  }

  /** Encodes the latest cutout at full size, after any running refinement. */
  async exportPng(): Promise<Blob> {
    for (;;) {
      while (this.activeRestart ?? this.activeLoop) {
        await (this.activeRestart ?? this.activeLoop);
      }
      const result = this.result;
      if (!result) {
        throw new Error('There is no finished cutout to export.');
      }
      try {
        return await result.toPngBlob();
      } catch (error) {
        // A change during the export disposes the result. The export then continues with the new one.
        if (result === this.result || this.isDisposed) {
          throw error;
        }
      }
    }
  }

  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this.isDisposed = true;
    this.abortController?.abort();
    this.releaseResult();
    this.processor.dispose();
    this.images.photo?.bitmap.close();
    this.images.mask?.bitmap.close();
    this.closeRetiredBitmaps();
  }

  private async replaceProcessor(): Promise<void> {
    this.abortController?.abort();
    this.onState({ kind: 'working' });
    await this.activeLoop;
    this.releaseResult();
    this.processor.dispose();
    try {
      if (this.isDisposed) {
        return;
      }
      const processor = await this.createProcessor();
      this.processor = processor;
      if (this.isDisposed) {
        processor.dispose();
        return;
      }
    } catch (error) {
      this.fail(error);
      return;
    } finally {
      this.activeRestart = null;
    }
    await this.refineLatest();
  }

  private async load(file: File, role: ImageRole): Promise<void> {
    const load = ++this.latestLoad[role];
    this.requestedSampleId = this.shownSampleId;
    let image: LoadedImage;
    try {
      image = await loadImageFile(file, role);
    } catch (error) {
      if (load === this.latestLoad[role]) {
        this.fail(error);
      }
      return;
    }
    if (this.shownSampleId !== null && load === this.latestLoad[role]) {
      // The sample photo and mask fit only each other, so a user file replaces both.
      this.shownSampleId = null;
      this.requestedSampleId = null;
      const otherRole = role === 'photo' ? 'mask' : 'photo';
      const other = this.images[otherRole];
      if (other) {
        this.retiredBitmaps.push(other.bitmap);
        this.images[otherRole] = null;
      }
    }
    await this.replaceImage(role, load, image);
  }

  private async replaceImage(role: ImageRole, load: number, image: LoadedImage): Promise<void> {
    if (load !== this.latestLoad[role] || this.isDisposed) {
      image.bitmap.close();
      return;
    }
    const previous = this.images[role];
    if (previous) {
      this.retiredBitmaps.push(previous.bitmap);
    }
    this.images[role] = image;
    await this.refineLatest();
  }

  private refineLatest(): Promise<void> {
    if (this.activeRestart) {
      // The restart ends with a refinement of the latest inputs.
      return this.activeRestart;
    }
    this.revision += 1;
    this.abortController?.abort();
    this.activeLoop ??= this.refineUntilCurrent();
    return this.activeLoop;
  }

  private async refineUntilCurrent(): Promise<void> {
    let finishedRevision: number;
    do {
      finishedRevision = this.revision;
      await this.refineOnce();
    } while (finishedRevision !== this.revision && !this.isDisposed);
    this.activeLoop = null;
  }

  private async refineOnce(): Promise<void> {
    const { photo, mask } = this.images;
    if (!photo || !mask) {
      this.releaseResult();
      this.onState({ kind: 'empty' });
      return;
    }
    const abortController = new AbortController();
    const { signal } = abortController;
    this.abortController = abortController;
    this.onState({ kind: 'working' });
    this.releaseResult();

    let result: MatteResult | null = null;
    try {
      const start = performance.now();
      result = await this.processor.refine(photo.bitmap, mask.bitmap, this.currentConfiguration, {
        signal,
      });
      const cutout = await result.toImageData();
      const foreground = await result.toForegroundImageData();
      const milliseconds = performance.now() - start;
      if (signal.aborted) {
        result.dispose();
        return;
      }
      this.result = result;
      this.resultHasForeground = foreground !== null;
      this.closeRetiredBitmaps();
      this.onState({
        kind: 'ready',
        refinement: { photo: photo.bitmap, cutout, foreground, milliseconds },
        warning: haveSameAspectRatio(photo.bitmap, mask.bitmap)
          ? null
          : 'The mask has a different aspect ratio from the photo, so its edges may not fit.',
      });
    } catch (error) {
      result?.dispose();
      if (!signal.aborted) {
        this.fail(error);
      }
    }
  }

  private fail(error: unknown): void {
    if (!this.isDisposed) {
      this.onState({
        kind: 'failed',
        failure: describeFailure(error, this.images.photo?.bitmap ?? null),
      });
    }
  }

  private releaseResult(): void {
    this.result?.dispose();
    this.result = null;
  }

  private closeRetiredBitmaps(): void {
    for (const bitmap of this.retiredBitmaps.splice(0)) {
      bitmap.close();
    }
  }
}
