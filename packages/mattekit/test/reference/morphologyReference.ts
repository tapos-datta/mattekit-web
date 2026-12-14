/** Plain CPU grey morphology with a square window and clamped edges, blended for fractional shifts. */
export function referenceMorphologyShift(
  mask: readonly number[],
  width: number,
  height: number,
  shift: number,
): number[] {
  const distance = Math.abs(shift);
  const radius = Math.trunc(distance);
  const fraction = distance - radius;
  const useMinimum = shift < 0.0;
  const lower = referenceMorphologyExtreme(mask, width, height, radius, useMinimum);
  if (fraction <= 0.0001) {
    return lower;
  }
  const upper = referenceMorphologyExtreme(mask, width, height, radius + 1, useMinimum);
  return lower.map((lowValue, index) => lowValue + ((upper[index] ?? lowValue) - lowValue) * fraction);
}

/** Separable square-window min or max morphology with edge clamping. */
export function referenceMorphologyExtreme(
  mask: readonly number[],
  width: number,
  height: number,
  radius: number,
  useMinimum: boolean,
): number[] {
  if (radius <= 0) {
    return [...mask];
  }
  const rows = new Array<number>(width * height).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let best = mask[rowOffset + x] ?? 0.0;
      const startX = Math.max(0, x - radius);
      const endX = Math.min(width - 1, x + radius);
      for (let sampleX = startX; sampleX <= endX; sampleX += 1) {
        const sample = mask[rowOffset + sampleX] ?? 0.0;
        best = useMinimum ? Math.min(best, sample) : Math.max(best, sample);
      }
      rows[rowOffset + x] = best;
    }
  }

  const output = new Array<number>(width * height).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    const startY = Math.max(0, y - radius);
    const endY = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x += 1) {
      let best = rows[y * width + x] ?? 0.0;
      for (let sampleY = startY; sampleY <= endY; sampleY += 1) {
        const sample = rows[sampleY * width + x] ?? 0.0;
        best = useMinimum ? Math.min(best, sample) : Math.max(best, sample);
      }
      output[y * width + x] = best;
    }
  }
  return output;
}
