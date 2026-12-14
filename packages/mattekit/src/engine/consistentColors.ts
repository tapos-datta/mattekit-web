import type { GpuCommandRecorder, GpuTextureHandle, TextureBorrower } from './backend.js';
import type { PreparedMasks } from './maskPreparation.js';
import type { PullPushFill } from './pullPushFill.js';

const SEED_WINDOW = 5;
const TRUST_WINDOW = 5;

/**
 * Consistent edge colors: pull-push fill of sure subject and background seeds,
 * 5x5 smoothed trust map, and per-pixel decontamination honoring `protectsSubject`.
 */
export class ConsistentColors {
  private readonly fill: PullPushFill;

  constructor(fill: PullPushFill) {
    this.fill = fill;
  }

  encode(
    image: GpuTextureHandle,
    masks: PreparedMasks,
    output: GpuTextureHandle,
    foreground: GpuTextureHandle | null,
    protectsSubject: boolean,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): void {
    const width = image.width;
    const height = image.height;
    const mask = masks.colors;

    const minimumMask = borrow(width, height, 'r32float');
    const maximumMask = borrow(width, height, 'r32float');
    recorder.morphology(mask, minimumMask, SEED_WINDOW, 'min', borrow);
    recorder.morphology(mask, maximumMask, SEED_WINDOW, 'max', borrow);

    const filled = this.fill.encode(image, minimumMask, maximumMask, recorder, borrow);

    const trust = borrow(width, height, 'r32float');
    recorder.dispatch(
      'consistentTrust',
      [image, minimumMask, maximumMask, filled.subject, filled.background],
      [trust],
      width,
      height,
    );

    const blurredTrust = borrow(width, height, 'r32float');
    recorder.boxBlur(trust, blurredTrust, TRUST_WINDOW, 'clamp', borrow);

    const readTextures = [
      image,
      mask,
      minimumMask,
      maximumMask,
      filled.subject,
      filled.background,
      blurredTrust,
      masks.alpha,
    ];
    const writeTextures = foreground !== null ? [output, foreground] : [output];
    const kernel =
      foreground !== null ? 'consistentCompositeWithForeground' : 'consistentComposite';

    recorder.dispatch(
      kernel,
      readTextures,
      writeTextures,
      width,
      height,
      new Float32Array([protectsSubject ? 1.0 : 0.0, 0.0, 0.0, 0.0]),
    );
  }
}
