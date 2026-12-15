/** A decoded image file. The owner must call `bitmap.close()`. */
export interface LoadedImage {
  readonly name: string;
  readonly bitmap: ImageBitmap;
}

export type ImageRole = 'photo' | 'mask';

/** The browser could not decode a file as an image. */
export class ImageLoadError extends Error {
  readonly fileName: string;
  readonly role: ImageRole;

  constructor(fileName: string, role: ImageRole, cause: unknown) {
    super(`The file "${fileName}" could not be decoded as an image.`, { cause });
    this.name = 'ImageLoadError';
    this.fileName = fileName;
    this.role = role;
  }
}

/** Decodes a file with its EXIF orientation applied. Mask values are data, so they keep their stored bytes. */
export async function loadImageFile(file: File, role: ImageRole): Promise<LoadedImage> {
  try {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
      premultiplyAlpha: 'none',
      colorSpaceConversion: role === 'mask' ? 'none' : 'default',
    });
    return { name: file.name, bitmap };
  } catch (error) {
    throw new ImageLoadError(file.name, role, error);
  }
}

export function resizeBitmap(bitmap: ImageBitmap, scale: number): Promise<ImageBitmap> {
  return createImageBitmap(bitmap, {
    resizeWidth: Math.max(1, Math.floor(bitmap.width * scale)),
    resizeHeight: Math.max(1, Math.floor(bitmap.height * scale)),
    resizeQuality: 'high',
    premultiplyAlpha: 'none',
  });
}

/** A mask is stretched to the photo size, so a different aspect ratio moves the edges. */
export function haveSameAspectRatio(photo: ImageBitmap, mask: ImageBitmap): boolean {
  const ratio = photo.width / photo.height / (mask.width / mask.height);
  return Math.abs(ratio - 1.0) < 0.01;
}
