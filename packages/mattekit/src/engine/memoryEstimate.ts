import {
  resolveEdgeTint,
  resolveGuidedFilterPlan,
  resolveInwardFeatherWidth,
  resolveLargePassScale,
} from '../configuration.js';
import type { MatteConfiguration } from '../configuration.js';

/**
 * Conservative peak GPU memory estimate for one WebGPU refinement (bytes).
 * Accounts for `rgba16float` color textures (8 B/px), `r32float` single-channel masks (4 B/px),
 * `rgba32float` guided-filter statistics (16 B/px), pull-push pyramids, and output/readback textures.
 */
const CONSISTENT_BYTES_PER_PIXEL = 96;
const BLUR_FUSION_BYTES_PER_PIXEL = 112;
const REDUCED_LARGE_PASS_BYTES_PER_PIXEL = 12;
const EDGE_TINT_BYTES_PER_PIXEL = 40;
const FOREGROUND_BYTES_PER_PIXEL = 8;
const INWARD_FEATHER_BYTES_PER_PIXEL = 16;
const GUIDED_FILTER_BYTES_PER_GUIDE_PIXEL = 144;

/** Default per-processor GPU memory budget (512 MB) to prevent silent WebGPU OOM / device loss. */
export const DEFAULT_MAX_MEMORY_BYTES = 512 * 1024 * 1024;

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

  let total = width * height * perPixel;
  if (configuration.maskRefinement !== null) {
    const plan = resolveGuidedFilterPlan(configuration.maskRefinement, width, height);
    total += plan.guideWidth * plan.guideHeight * GUIDED_FILTER_BYTES_PER_GUIDE_PIXEL;
  }
  return total;
}
