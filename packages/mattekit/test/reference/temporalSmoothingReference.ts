export function smoothstep(lower: number, upper: number, value: number): number {
  const t = Math.min(Math.max((value - lower) / (upper - lower), 0.0), 1.0);
  return t * t * (3.0 - 2.0 * t);
}

/** Plain CPU temporal smoothing: blends with previous frame when |now - before| < 0.1, fades out to 0.3. */
export function referenceTemporalSmooth(
  frames: readonly (readonly number[])[],
  smoothing: number,
): number[][] {
  const results: number[][] = [];
  for (const frame of frames) {
    const previous = results[results.length - 1];
    if (!previous) {
      results.push([...frame]);
      continue;
    }
    const smoothed = frame.map((now, index) => {
      const before = previous[index] ?? now;
      const keep = smoothing * (1.0 - smoothstep(0.1, 0.3, Math.abs(now - before)));
      return now + (before - now) * keep;
    });
    results.push(smoothed);
  }
  return results;
}
