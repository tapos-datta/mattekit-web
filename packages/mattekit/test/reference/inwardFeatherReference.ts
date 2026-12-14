/** Plain CPU inward feather: 0.8 px Gaussian antialias, Gaussian spread with sigma = width / 2, then minimum. */
export function referenceInwardFeather(
  mask: readonly number[],
  width: number,
  height: number,
  featherWidth: number,
  antialiasSigma = 0.8,
): number[] {
  const antialiased = referenceGaussianBlur(mask, width, height, antialiasSigma);
  const spread = referenceGaussianBlur(antialiased, width, height, featherWidth / 2.0);
  return spread.map((spreadValue, index) => Math.min(spreadValue, antialiased[index] ?? spreadValue));
}

/** Separable Gaussian blur truncated at 4 sigma with clamped borders. */
export function referenceGaussianBlur(
  pixels: readonly number[],
  width: number,
  height: number,
  sigma: number,
): number[] {
  const radius = Math.max(1, Math.ceil(4.0 * sigma));
  const weights: number[] = [];
  let total = 0.0;
  for (let offset = -radius; offset <= radius; offset += 1) {
    const weight = Math.exp(-(offset * offset) / (2.0 * sigma * sigma));
    weights.push(weight);
    total += weight;
  }
  const normalized = weights.map((weight) => weight / total);

  const rows = new Array<number>(width * height).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let sum = 0.0;
      for (let k = -radius; k <= radius; k += 1) {
        const sampleX = Math.min(Math.max(x + k, 0), width - 1);
        sum += (normalized[k + radius] ?? 0.0) * (pixels[rowOffset + sampleX] ?? 0.0);
      }
      rows[rowOffset + x] = sum;
    }
  }

  const output = new Array<number>(width * height).fill(0.0);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0.0;
      for (let k = -radius; k <= radius; k += 1) {
        const sampleY = Math.min(Math.max(y + k, 0), height - 1);
        sum += (normalized[k + radius] ?? 0.0) * (rows[sampleY * width + x] ?? 0.0);
      }
      output[y * width + x] = sum;
    }
  }
  return output;
}
