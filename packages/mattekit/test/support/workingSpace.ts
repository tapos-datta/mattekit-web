import type { RgbColor, RgbaColor } from './syntheticScenes.js';

/** The engine works in linear Display P3 with the bottom row first. These helpers convert reference data. */

function srgbToDisplayP3([red, green, blue]: RgbColor): RgbColor {
  return [
    0.822462 * red + 0.177538 * green,
    0.0331942 * red + 0.9668058 * green,
    0.0170826 * red + 0.0723974 * green + 0.9105199 * blue,
  ];
}

function displayP3ToSrgb([red, green, blue]: RgbColor): RgbColor {
  return [
    1.2249402 * red - 0.2249402 * green,
    -0.042057 * red + 1.042057 * green,
    -0.0196376 * red - 0.0786361 * green + 1.0982736 * blue,
  ];
}

export function flipRows<Pixel>(pixels: readonly Pixel[], width: number): Pixel[] {
  const flipped: Pixel[] = [];
  for (let start = pixels.length - width; start >= 0; start -= width) {
    flipped.push(...pixels.slice(start, start + width));
  }
  return flipped;
}

export function toWorkingColors(colors: readonly RgbColor[], width: number): RgbColor[] {
  return flipRows(colors.map(srgbToDisplayP3), width);
}

/** Converts straight working colors to linear sRGB, clipped to the range of the 8-bit output. */
export function fromWorkingColors(colors: readonly RgbColor[], width: number): RgbColor[] {
  return flipRows(colors, width).map((color) => {
    const [red, green, blue] = displayP3ToSrgb(color);
    const clip = (value: number): number => Math.min(Math.max(value, 0.0), 1.0);
    return [clip(red), clip(green), clip(blue)];
  });
}

/** Converts premultiplied working pixels to premultiplied linear sRGB, clipped as straight colors. */
export function fromWorkingPixels(pixels: readonly RgbaColor[], width: number): RgbaColor[] {
  const straight = pixels.map(([red, green, blue, alpha]): RgbColor =>
    alpha > 1e-5 ? [red / alpha, green / alpha, blue / alpha] : [0.0, 0.0, 0.0],
  );
  const alphas = flipRows(
    pixels.map((pixel) => pixel[3]),
    width,
  );
  return fromWorkingColors(straight, width).map(([red, green, blue], index) => {
    const alpha = alphas[index] ?? 0.0;
    return [red * alpha, green * alpha, blue * alpha, alpha];
  });
}
