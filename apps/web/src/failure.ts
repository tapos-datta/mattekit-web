import { MatteError } from 'mattekit';
import { ImageLoadError } from './imageLoader.js';
import { SampleLoadError } from './samples.js';

/** What the user can do after a failure, apart from choosing other files. */
export type Recovery =
  | { readonly kind: 'none' }
  | { readonly kind: 'restart' }
  | { readonly kind: 'reduceSize'; readonly scale: number };

export interface Failure {
  readonly message: string;
  readonly recovery: Recovery;
}

/** Largest texture side that every WebGPU device supports. */
const GUARANTEED_TEXTURE_SIDE = 8192;

/** Keeps a reduced photo slightly below the memory limit, because its sides are rounded to whole pixels. */
const MEMORY_MARGIN = 0.98;

function describeMatteError(error: MatteError, photo: ImageBitmap | null): Failure {
  switch (error.code) {
    case 'webgpuUnavailable':
      return {
        message: 'WebGPU is not available in this browser or on this device.',
        recovery: { kind: 'none' },
      };
    case 'deviceLost':
      return {
        message: 'The connection to the GPU was lost. Your files and settings are kept.',
        recovery: { kind: 'restart' },
      };
    case 'insufficientMemory': {
      const { requiredBytes, availableBytes } = error;
      const isEstimated = requiredBytes !== undefined && requiredBytes > 0 && availableBytes;
      const scale = isEstimated
        ? Math.min(Math.sqrt(availableBytes / requiredBytes) * MEMORY_MARGIN, 0.9)
        : 0.5;
      return {
        message: 'This photo needs more GPU memory than is available at its full size.',
        recovery: { kind: 'reduceSize', scale },
      };
    }
    case 'invalidImage': {
      const longSide = photo ? Math.max(photo.width, photo.height) : 0;
      if (longSide > GUARANTEED_TEXTURE_SIDE) {
        return {
          message: 'This photo has more pixels per side than this GPU supports.',
          recovery: { kind: 'reduceSize', scale: GUARANTEED_TEXTURE_SIDE / longSide },
        };
      }
      return {
        message: 'The photo could not be used. Choose another file.',
        recovery: { kind: 'none' },
      };
    }
    case 'invalidMask':
      return {
        message: 'The mask could not be used. Choose another file.',
        recovery: { kind: 'none' },
      };
    default:
      return { message: error.message, recovery: { kind: 'restart' } };
  }
}

export function describeFailure(error: unknown, photo: ImageBitmap | null): Failure {
  if (error instanceof MatteError) {
    return describeMatteError(error, photo);
  }
  if (error instanceof ImageLoadError) {
    return {
      message: `"${error.fileName}" is not an image that this browser can open. Use a PNG, JPEG, or WebP file.`,
      recovery: { kind: 'none' },
    };
  }
  if (error instanceof SampleLoadError) {
    return {
      message:
        'The sample could not be loaded. Check the connection, or use your own photo and mask.',
      recovery: { kind: 'none' },
    };
  }
  return {
    message: error instanceof Error ? error.message : String(error),
    recovery: { kind: 'restart' },
  };
}
