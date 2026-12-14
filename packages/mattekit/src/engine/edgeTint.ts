import type { GpuCommandRecorder, GpuTextureHandle, TextureBorrower } from './backend.js';
import type { PreparedMasks } from './maskPreparation.js';
import type { PullPushFill } from './pullPushFill.js';

const BRIGHTNESS_MARGIN = 6;
const GATE_WINDOW = 5;

/**
 * Edge hue tinting: transfers nearby core subject hue onto mix-gated edge pixels
 * while capping luminance at the brightest nearby core pixel and keeping alpha unchanged.
 */
export class EdgeTint {
  private readonly fill: PullPushFill;

  constructor(fill: PullPushFill) {
    this.fill = fill;
  }

  encode(
    image: GpuTextureHandle,
    masks: PreparedMasks,
    colors: GpuTextureHandle,
    output: GpuTextureHandle,
    foreground: GpuTextureHandle | null,
    strength: number,
    band: number,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): void {
    const width = image.width;
    const height = image.height;
    const bandWindow = 2 * band + 1;

    const coreMask = borrow(width, height, 'r32float');
    const clearMask = borrow(width, height, 'r32float');
    recorder.morphology(masks.colors, coreMask, bandWindow, 'min', borrow);
    recorder.morphology(masks.colors, clearMask, bandWindow, 'max', borrow);

    const filled = this.fill.encode(image, coreMask, clearMask, recorder, borrow);

    const negativeLuminance = borrow(width, height, 'r32float');
    const core = borrow(width, height, 'r32float');
    recorder.dispatch('edgeTintSeeds', [image, coreMask], [negativeLuminance, core], width, height);

    const brightestCore = borrow(width, height, 'r32float');
    recorder.morphology(
      negativeLuminance,
      brightestCore,
      2 * (band + BRIGHTNESS_MARGIN) + 1,
      'min',
      borrow,
    );

    const blurredCore = borrow(width, height, 'r32float');
    recorder.boxBlur(core, blurredCore, bandWindow, 'clamp', borrow);

    // Reuse core and negativeLuminance textures for gate and blurredGate.
    const gate = core;
    const blurredGate = negativeLuminance;
    recorder.dispatch(
      'edgeTintGate',
      [image, coreMask, clearMask, filled.subject, filled.background],
      [gate],
      width,
      height,
    );
    recorder.boxBlur(gate, blurredGate, GATE_WINDOW, 'clamp', borrow);

    const readTextures = [
      image,
      masks.alpha,
      coreMask,
      filled.subject,
      brightestCore,
      blurredCore,
      blurredGate,
      colors,
    ];
    const writeTextures = foreground !== null ? [output, foreground] : [output];
    const kernel = foreground !== null ? 'edgeTintCompositeWithForeground' : 'edgeTintComposite';

    recorder.dispatch(
      kernel,
      readTextures,
      writeTextures,
      width,
      height,
      new Float32Array([strength, 0.0, 0.0, 0.0]),
    );
  }
}
