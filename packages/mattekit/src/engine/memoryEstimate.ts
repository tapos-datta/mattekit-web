import {
  resolveEdgeFeather,
  resolveEdgeShift,
  resolveEdgeTint,
  resolveGuidedFilterPlan,
  resolveInwardFeatherWidth,
  resolveLargePassScale,
} from '../configuration.js';
import type { MatteConfiguration } from '../configuration.js';

/**
 * Peak GPU texture memory of one refinement, in bytes per image pixel. The values are the texture pool sizes
 * that each stage produces, plus 20 bytes for the two uploads, the cutout, and the mask of the result.
 * The browser test compares them with the real pool, so a change to the textures of a stage must update them.
 */
const CONSISTENT_BYTES_PER_PIXEL = 95;
const BLUR_FUSION_BYTES_PER_PIXEL = 108;
const REDUCED_LARGE_PASS_BYTES_PER_PIXEL = 13;
const EDGE_TINT_BYTES_PER_PIXEL = 43;
const FOREGROUND_BYTES_PER_PIXEL = 8;
const INWARD_FEATHER_BYTES_PER_PIXEL = 12;
const EDGE_SHIFT_BYTES_PER_PIXEL = 12;
const EDGE_FEATHER_BYTES_PER_PIXEL = 4;
const GUIDED_FILTER_BYTES_PER_PIXEL = 4;
const GUIDED_FILTER_BYTES_PER_GUIDE_PIXEL = 168;

/** Default GPU memory budget of one processor (4 GB), which covers a 24-megapixel photo. */
export const DEFAULT_MAX_MEMORY_BYTES = 4 * 1024 * 1024 * 1024;

export function estimateRefinementBytes(
  width: number,
  height: number,
  configuration: MatteConfiguration,
): number {
  let perPixel: number;
  if (configuration.colorEstimation.kind === 'consistent') {
    perPixel = CONSISTENT_BYTES_PER_PIXEL;
  } else {
    perPixel = BLUR_FUSION_BYTES_PER_PIXEL;
    if (resolveLargePassScale(configuration) < 1.0) {
      perPixel += REDUCED_LARGE_PASS_BYTES_PER_PIXEL;
    }
  }
  if (resolveEdgeTint(configuration) > 0.0) {
    perPixel += EDGE_TINT_BYTES_PER_PIXEL;
  }
  if (configuration.outputsForeground) {
    perPixel += FOREGROUND_BYTES_PER_PIXEL;
  }
  if (resolveInwardFeatherWidth(configuration, Math.max(width, height)) > 0.0) {
    perPixel += INWARD_FEATHER_BYTES_PER_PIXEL;
  }
  if (resolveEdgeShift(configuration) !== 0.0) {
    perPixel += EDGE_SHIFT_BYTES_PER_PIXEL;
  }
  if (resolveEdgeFeather(configuration) > 0.0) {
    perPixel += EDGE_FEATHER_BYTES_PER_PIXEL;
  }

  let total = width * height * perPixel;
  if (configuration.maskRefinement !== null) {
    const plan = resolveGuidedFilterPlan(configuration.maskRefinement, width, height);
    total += width * height * GUIDED_FILTER_BYTES_PER_PIXEL;
    total += plan.guideWidth * plan.guideHeight * GUIDED_FILTER_BYTES_PER_GUIDE_PIXEL;
  }
  return total;
}
