import type { GpuCommandRecorder, GpuTextureHandle, TextureBorrower } from './backend.js';

export interface PullPushResult {
  readonly subject: GpuTextureHandle;
  readonly background: GpuTextureHandle;
}

/**
 * Pull-push fill (Gortler et al., "The Lumigraph", 1996) of subject and background seed sets
 * from half resolution down to 1x1 and back up.
 */
export class PullPushFill {
  static levelSizes(width: number, height: number): Array<{ width: number; height: number }> {
    const sizes: Array<{ width: number; height: number }> = [];
    let levelWidth = width;
    let levelHeight = height;
    while (levelWidth > 1 || levelHeight > 1) {
      levelWidth = Math.floor((levelWidth + 1) / 2);
      levelHeight = Math.floor((levelHeight + 1) / 2);
      sizes.push({ width: levelWidth, height: levelHeight });
    }
    return sizes;
  }

  encode(
    image: GpuTextureHandle,
    minimumMask: GpuTextureHandle,
    maximumMask: GpuTextureHandle,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): PullPushResult {
    const sizes = PullPushFill.levelSizes(image.width, image.height);
    const seeds: PullPushResult[] = [];

    for (let index = 0; index < sizes.length; index += 1) {
      const size = sizes[index];
      if (!size) {
        continue;
      }
      const subject = borrow(size.width, size.height, 'rgba16float');
      const background = borrow(size.width, size.height, 'rgba16float');
      if (index === 0) {
        recorder.dispatch(
          'pullFromImage',
          [image, minimumMask, maximumMask],
          [subject, background],
          size.width,
          size.height,
        );
      } else {
        const previous = seeds[index - 1];
        if (previous) {
          recorder.dispatch(
            'pullDown',
            [previous.subject, previous.background],
            [subject, background],
            size.width,
            size.height,
          );
        }
      }
      seeds.push({ subject, background });
    }

    let filled: PullPushResult | null = null;
    for (let index = sizes.length - 1; index >= 0; index -= 1) {
      const size = sizes[index];
      const seedLevel = seeds[index];
      if (!size || !seedLevel) {
        continue;
      }
      const subject = borrow(size.width, size.height, 'rgba16float');
      const background = borrow(size.width, size.height, 'rgba16float');
      const coarse = filled ?? seedLevel;
      recorder.dispatch(
        'pushUp',
        [seedLevel.subject, seedLevel.background, coarse.subject, coarse.background],
        [subject, background],
        size.width,
        size.height,
        new Float32Array([filled === null ? 1.0 : 0.0, 0.0, 0.0, 0.0]),
      );
      filled = { subject, background };
    }

    if (filled !== null) {
      return filled;
    }

    // 1x1 degenerate image has no half-size level below it.
    const subject = borrow(1, 1, 'rgba16float');
    const background = borrow(1, 1, 'rgba16float');
    recorder.dispatch(
      'pullFromImage',
      [image, minimumMask, maximumMask],
      [subject, background],
      1,
      1,
    );
    return { subject, background };
  }
}
