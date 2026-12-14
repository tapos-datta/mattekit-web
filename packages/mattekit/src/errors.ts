/** Machine-readable error codes thrown by MatteKit Web. */
export type MatteErrorCode =
  | 'webgpuUnavailable'
  | 'shaderCompilationFailed'
  | 'gpuExecutionFailed'
  | 'deviceLost'
  | 'insufficientMemory'
  | 'invalidImage'
  | 'invalidMask'
  | 'outputCreationFailed'
  | 'noForegroundFound'
  | 'segmentationFailed'
  | 'disposed';

/** Typed error thrown by MatteKit operations. Cancelled calls throw a DOMException named `AbortError`. */
export class MatteError extends Error {
  readonly code: MatteErrorCode;
  readonly requiredBytes?: number;
  readonly availableBytes?: number | null;

  constructor(
    code: MatteErrorCode,
    message: string,
    options?: ErrorOptions & { requiredBytes?: number; availableBytes?: number | null },
  ) {
    super(message, options);
    this.name = 'MatteError';
    this.code = code;
    if (options?.requiredBytes !== undefined) {
      this.requiredBytes = options.requiredBytes;
    }
    if (options?.availableBytes !== undefined) {
      this.availableBytes = options.availableBytes;
    }
  }

  static webgpuUnavailable(detail?: string): MatteError {
    return new MatteError(
      'webgpuUnavailable',
      detail ?? 'WebGPU is not available in this browser or device.',
    );
  }

  static shaderCompilationFailed(detail: string): MatteError {
    return new MatteError(
      'shaderCompilationFailed',
      `MatteKit GPU shaders failed to compile: ${detail}`,
    );
  }

  static gpuExecutionFailed(detail: string, cause?: unknown): MatteError {
    return new MatteError(
      'gpuExecutionFailed',
      `GPU execution did not complete: ${detail}`,
      cause !== undefined ? { cause } : undefined,
    );
  }

  static deviceLost(detail?: string): MatteError {
    return new MatteError(
      'deviceLost',
      detail ? `The WebGPU device was lost: ${detail}` : 'The WebGPU device was lost.',
    );
  }

  static insufficientMemory(requiredBytes: number, availableBytes: number | null): MatteError {
    const requiredMb = (requiredBytes / (1024 * 1024)).toFixed(1);
    const message =
      availableBytes !== null
        ? `The refinement needs about ${requiredMb} MB of GPU memory, but only ${(availableBytes / (1024 * 1024)).toFixed(1)} MB is available.`
        : `There is not enough GPU memory for the refinement (needs about ${requiredMb} MB).`;
    return new MatteError('insufficientMemory', message, { requiredBytes, availableBytes });
  }

  static invalidImage(detail?: string): MatteError {
    return new MatteError(
      'invalidImage',
      detail ?? 'The image is empty or exceeds the GPU texture dimension limit.',
    );
  }

  static invalidMask(detail?: string): MatteError {
    return new MatteError(
      'invalidMask',
      detail ?? 'The mask is empty or cannot be decoded.',
    );
  }

  static outputCreationFailed(detail?: string): MatteError {
    return new MatteError(
      'outputCreationFailed',
      detail ?? 'The refinement result could not be converted to the requested format.',
    );
  }

  static noForegroundFound(): MatteError {
    return new MatteError('noForegroundFound', 'No subject was found in the image.');
  }

  static segmentationFailed(detail: string, cause?: unknown): MatteError {
    return new MatteError(
      'segmentationFailed',
      `The mask provider failed to segment the image: ${detail}`,
      cause !== undefined ? { cause } : undefined,
    );
  }

  static disposed(subject = 'MatteProcessor'): MatteError {
    return new MatteError('disposed', `${subject} has been disposed and can no longer be used.`);
  }
}

/** Creates a standard AbortError DOMException for cancelled refinements. */
export function createAbortError(): DOMException {
  return new DOMException('The refinement operation was aborted.', 'AbortError');
}
