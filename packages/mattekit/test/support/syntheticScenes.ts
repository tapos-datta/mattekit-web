/** Three-channel linear RGB pixel. */
export type RgbColor = readonly [number, number, number];

/** Four-channel linear RGBA pixel. */
export type RgbaColor = readonly [number, number, number, number];

/** Linear synthetic scene with known foreground, background, and alpha: `I = alpha * F + (1 - alpha) * B`. */
export interface SyntheticScene {
  readonly width: number;
  readonly height: number;
  readonly foreground: readonly RgbColor[];
  readonly background: readonly RgbColor[];
  readonly alpha: readonly number[];
  readonly composite: readonly RgbColor[];
}

export type BackgroundKind = 'greenScreen' | 'smoothTexture';

/** Converts a linear light component in [0, 1] to 8-bit sRGB byte [0, 255]. */
export function linearToSrgbByte(linear: number): number {
  const clamped = Math.min(Math.max(linear, 0.0), 1.0);
  const encoded =
    clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1.0 / 2.4) - 0.055;
  return Math.round(Math.min(Math.max(encoded, 0.0), 1.0) * 255);
}

/** Converts an 8-bit sRGB byte [0, 255] to linear light in [0, 1]. */
export function srgbByteToLinear(byte: number): number {
  const normalized = Math.min(Math.max(byte / 255, 0.0), 1.0);
  return normalized <= 0.04045
    ? normalized / 12.92
    : Math.pow((normalized + 0.055) / 1.055, 2.4);
}

/** Soft disk with 24 radial hair-like strands over a known background, matching MatteKit 0.4.0 SceneFactory. */
export function createSubjectWithStrands(
  width: number,
  height: number,
  backgroundKind: BackgroundKind,
): SyntheticScene {
  const foreground: RgbColor[] = [];
  const background: RgbColor[] = [];
  const alpha: number[] = [];
  const composite: RgbColor[] = [];

  const centerX = width / 2.0;
  const centerY = height / 2.0;
  const shortSide = Math.min(width, height);
  const radius = shortSide * 0.28;
  const strandLength = shortSide * 0.15;
  const strandCount = 24;
  const strandSpacing = (2.0 * Math.PI) / strandCount;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pointX = x + 0.5;
      const pointY = y + 0.5;
      const fg: RgbColor = [
        0.15 + (0.7 * pointX) / width,
        0.25 + 0.25 * (1.0 + Math.sin(pointY * 0.05)),
        0.8 - (0.6 * pointY) / height,
      ];
      const bg: RgbColor =
        backgroundKind === 'greenScreen'
          ? [0.05, 0.85, 0.1]
          : [
              0.1 + 0.15 * (1.0 + Math.sin(pointX * 0.07)),
              0.6 + 0.2 * Math.cos(pointY * 0.05),
              0.2,
            ];

      const deltaX = pointX - centerX;
      const deltaY = pointY - centerY;
      const distance = Math.hypot(deltaX, deltaY);
      const diskAlpha = Math.min(Math.max((radius - distance) / 6.0 + 0.5, 0.0), 1.0);

      let strandAlpha = 0.0;
      const angle = Math.atan2(deltaY, deltaX);
      const nearestStrandAngle = Math.round(angle / strandSpacing) * strandSpacing;
      const alongStrand = distance - radius;
      if (alongStrand > 0.0 && alongStrand < strandLength) {
        const acrossStrand = Math.abs(distance * Math.sin(angle - nearestStrandAngle));
        const profile = Math.max(0.0, 1.0 - acrossStrand / 1.5);
        strandAlpha = 0.6 * profile * (1.0 - alongStrand / strandLength);
      }

      const pixelAlpha = Math.max(diskAlpha, strandAlpha);
      foreground.push(fg);
      background.push(bg);
      alpha.push(pixelAlpha);
      composite.push([
        pixelAlpha * fg[0] + (1.0 - pixelAlpha) * bg[0],
        pixelAlpha * fg[1] + (1.0 - pixelAlpha) * bg[1],
        pixelAlpha * fg[2] + (1.0 - pixelAlpha) * bg[2],
      ]);
    }
  }

  return { width, height, foreground, background, alpha, composite };
}

/** Encodes a linear RGB array into 8-bit sRGB RGBA bytes (alpha = 255). */
export function encodeLinearRgbToSrgbRgba(
  colors: readonly RgbColor[],
  width: number,
  height: number,
): Uint8ClampedArray {
  const bytes = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < colors.length; i += 1) {
    const color = colors[i];
    if (!color) {
      continue;
    }
    const offset = i * 4;
    bytes[offset] = linearToSrgbByte(color[0]);
    bytes[offset + 1] = linearToSrgbByte(color[1]);
    bytes[offset + 2] = linearToSrgbByte(color[2]);
    bytes[offset + 3] = 255;
  }
  return bytes;
}

/** Encodes a scalar mask [0, 1] into opaque grayscale RGBA bytes (R=G=B=value, A=255). */
export function encodeMaskToGrayRgba(
  mask: readonly number[],
  width: number,
  height: number,
): Uint8ClampedArray {
  const bytes = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < mask.length; i += 1) {
    const value = Math.round(Math.min(Math.max(mask[i] ?? 0.0, 0.0), 1.0) * 255);
    const offset = i * 4;
    bytes[offset] = value;
    bytes[offset + 1] = value;
    bytes[offset + 2] = value;
    bytes[offset + 3] = 255;
  }
  return bytes;
}

/** Encodes a scalar mask [0, 1] into alpha-channel RGBA bytes (R=G=B=255, A=value). */
export function encodeMaskToAlphaRgba(
  mask: readonly number[],
  width: number,
  height: number,
): Uint8ClampedArray {
  const bytes = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < mask.length; i += 1) {
    const value = Math.round(Math.min(Math.max(mask[i] ?? 0.0, 0.0), 1.0) * 255);
    const offset = i * 4;
    bytes[offset] = 255;
    bytes[offset + 1] = 255;
    bytes[offset + 2] = 255;
    bytes[offset + 3] = value;
  }
  return bytes;
}

const PATCH_COLORS: readonly RgbColor[] = [
  [0.85, 0.02, 0.03],
  [0.03, 0.7, 0.05],
  [0.04, 0.06, 0.8],
  [0.8, 0.65, 0.02],
  [0.02, 0.55, 0.6],
  [0.6, 0.03, 0.5],
  [0.3, 0.3, 0.3],
];

/**
 * The subject with strands, with saturated color patches in the subject and the background. Many edge pixels
 * are near the limits of the color tests, so a wrong color space or row order gives a visible difference.
 */
export function createPatchworkScene(width: number, height: number): SyntheticScene {
  const { alpha } = createSubjectWithStrands(width, height, 'greenScreen');
  const foreground: RgbColor[] = [];
  const background: RgbColor[] = [];
  const composite: RgbColor[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const patch = Math.floor(x / 11) * 3 + Math.floor(y / 9) * 5;
      const fg = PATCH_COLORS[patch % PATCH_COLORS.length] ?? [0.0, 0.0, 0.0];
      const bg = PATCH_COLORS[(patch * 2 + 3) % PATCH_COLORS.length] ?? [0.0, 0.0, 0.0];
      const a = alpha[y * width + x] ?? 0.0;
      foreground.push(fg);
      background.push(bg);
      composite.push([
        a * fg[0] + (1.0 - a) * bg[0],
        a * fg[1] + (1.0 - a) * bg[1],
        a * fg[2] + (1.0 - a) * bg[2],
      ]);
    }
  }
  return { width, height, foreground, background, alpha, composite };
}
