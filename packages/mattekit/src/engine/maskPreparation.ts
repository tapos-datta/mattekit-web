import {
  INWARD_FEATHER_ANTIALIAS_SIGMA,
  resolveEdgeFeather,
  resolveEdgeShift,
  resolveGuidedFilterPlan,
  resolveInwardFeatherWidth,
} from '../configuration.js';
import type { GuidedFilterPlan, MaskChannel, MatteConfiguration } from '../configuration.js';
import type { GpuCommandRecorder, GpuTextureHandle, TextureBorrower } from './backend.js';

/** Textures carrying a video mask from one frame to the next. */
export interface TemporalMask {
  readonly previous: GpuTextureHandle | null;
  readonly destination: GpuTextureHandle;
  readonly smoothing: number;
}

/** The two masks produced for one refinement: output alpha and color-stage mask. */
export interface PreparedMasks {
  readonly alpha: GpuTextureHandle;
  readonly colors: GpuTextureHandle;
}

const HARD_STEP_WINDOW = 5;

/**
 * Encodes all mask preparation stages: channel selection, whole-mask hard-step antialiasing,
 * optional Fast Color Guided Filter, morphological edge shift, Gaussian feather, optional
 * temporal smoothing, and color-only inward feather.
 */
export class MaskPreparation {
  encodeChannel(
    rendered: GpuTextureHandle,
    channel: MaskChannel,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): GpuTextureHandle {
    const output = borrow(rendered.width, rendered.height, 'r32float');
    let minimum: GpuTextureHandle = rendered;
    let mode = 0.0;
    if (channel === 'automatic') {
      mode = 0.0;
      minimum = borrow(1, 1, 'rgba16float');
      recorder.reduce2D(rendered, minimum, 'min', borrow);
    } else if (channel === 'red') {
      mode = 1.0;
    } else {
      mode = 2.0;
    }
    recorder.dispatch(
      'selectMaskChannel',
      [rendered, minimum],
      [output],
      rendered.width,
      rendered.height,
      new Float32Array([mode, 0.0, 0.0, 0.0]),
    );
    return output;
  }

  encode(
    image: GpuTextureHandle,
    mask: GpuTextureHandle,
    configuration: MatteConfiguration,
    temporal: TemporalMask | null,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): PreparedMasks {
    let current = this.encodeHardStepAntialias(mask, recorder, borrow);

    if (configuration.maskRefinement !== null) {
      const plan = resolveGuidedFilterPlan(
        configuration.maskRefinement,
        image.width,
        image.height,
      );
      current = this.encodeGuidedFilter(image, current, plan, recorder, borrow);
    }

    const shift = resolveEdgeShift(configuration);
    if (shift !== 0.0) {
      current = this.encodeShift(current, shift, recorder, borrow);
    }

    const feather = resolveEdgeFeather(configuration);
    if (feather > 0.0) {
      const feathered = borrow(current.width, current.height, 'r32float');
      recorder.gaussianBlur(current, feathered, feather, borrow);
      current = feathered;
    }

    if (temporal !== null) {
      recorder.dispatch(
        'temporalSmooth',
        [temporal.previous ?? current, current],
        [temporal.destination],
        current.width,
        current.height,
        new Float32Array([temporal.smoothing, 0.0, 0.0, 0.0]),
      );
      current = temporal.destination;
    }

    const inwardWidth = resolveInwardFeatherWidth(
      configuration,
      Math.max(current.width, current.height),
    );
    if (inwardWidth <= 0.0) {
      return { alpha: current, colors: current };
    }
    const colors = this.encodeInwardFeather(current, inwardWidth, recorder, borrow);
    return { alpha: current, colors };
  }

  private encodeHardStepAntialias(
    mask: GpuTextureHandle,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): GpuTextureHandle {
    const minimum = borrow(mask.width, mask.height, 'r32float');
    const maximum = borrow(mask.width, mask.height, 'r32float');
    const smoothed = borrow(mask.width, mask.height, 'r32float');
    const output = borrow(mask.width, mask.height, 'r32float');

    recorder.morphology(mask, minimum, HARD_STEP_WINDOW, 'min', borrow);
    recorder.morphology(mask, maximum, HARD_STEP_WINDOW, 'max', borrow);
    recorder.gaussianBlur(mask, smoothed, INWARD_FEATHER_ANTIALIAS_SIGMA, borrow);

    const statistics = borrow(mask.width, mask.height, 'rgba32float');
    recorder.dispatch('hardStepStatistics', [mask], [statistics], mask.width, mask.height);

    const meanStatistics = borrow(1, 1, 'rgba32float');
    recorder.reduce2D(statistics, meanStatistics, 'mean', borrow);

    recorder.dispatch(
      'antialiasHardSteps',
      [mask, minimum, maximum, smoothed, meanStatistics],
      [output],
      mask.width,
      mask.height,
    );
    return output;
  }

  private encodeGuidedFilter(
    image: GpuTextureHandle,
    mask: GpuTextureHandle,
    plan: GuidedFilterPlan,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): GpuTextureHandle {
    const width = plan.guideWidth;
    const height = plan.guideHeight;
    let guideImage = image;
    let guideMask = mask;
    if (width !== image.width || height !== image.height) {
      guideImage = borrow(width, height, 'rgba16float');
      guideMask = borrow(width, height, 'r32float');
      recorder.bilinearScale(image, guideImage);
      recorder.bilinearScale(mask, guideMask);
    }

    const stats0 = borrow(width, height, 'rgba32float');
    const stats1 = borrow(width, height, 'rgba32float');
    const stats2 = borrow(width, height, 'rgba32float');
    const stats3 = borrow(width, height, 'rgba32float');
    recorder.dispatch(
      'guidedStatistics',
      [guideImage, guideMask],
      [stats0, stats1, stats2, stats3],
      width,
      height,
    );

    const blurred0 = borrow(width, height, 'rgba32float');
    const blurred1 = borrow(width, height, 'rgba32float');
    const blurred2 = borrow(width, height, 'rgba32float');
    const blurred3 = borrow(width, height, 'rgba32float');
    recorder.boxBlur(stats0, blurred0, plan.kernelSize, 'zero', borrow);
    recorder.boxBlur(stats1, blurred1, plan.kernelSize, 'zero', borrow);
    recorder.boxBlur(stats2, blurred2, plan.kernelSize, 'zero', borrow);
    recorder.boxBlur(stats3, blurred3, plan.kernelSize, 'zero', borrow);

    // Reuse raw statistics textures for coefficients and their blur.
    const coefficients = stats0;
    const blurredCoefficients = stats1;
    recorder.dispatch(
      'guidedCoefficients',
      [blurred0, blurred1, blurred2, blurred3],
      [coefficients],
      width,
      height,
      new Float32Array([plan.epsilon, 0.0, 0.0, 0.0]),
    );
    recorder.boxBlur(coefficients, blurredCoefficients, plan.kernelSize, 'zero', borrow);

    const lowerLimit = borrow(width, height, 'r32float');
    const upperLimit = borrow(width, height, 'r32float');
    recorder.morphology(guideMask, lowerLimit, plan.kernelSize, 'min', borrow);
    recorder.morphology(guideMask, upperLimit, plan.kernelSize, 'max', borrow);

    const refined = borrow(image.width, image.height, 'r32float');
    recorder.dispatch(
      'guidedReconstruct',
      [image, blurredCoefficients, blurred3, lowerLimit, upperLimit],
      [refined],
      image.width,
      image.height,
    );
    return refined;
  }

  private encodeShift(
    mask: GpuTextureHandle,
    shift: number,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): GpuTextureHandle {
    const distance = Math.abs(shift);
    const radius = Math.trunc(distance);
    const fraction = distance - radius;
    const operation = shift < 0.0 ? 'min' : 'max';

    const runMorphology = (r: number): GpuTextureHandle => {
      if (r <= 0) {
        return mask;
      }
      const output = borrow(mask.width, mask.height, 'r32float');
      recorder.morphology(mask, output, 2 * r + 1, operation, borrow);
      return output;
    };

    const lower = runMorphology(radius);
    if (fraction <= 0.0001) {
      return lower;
    }
    const upper = runMorphology(radius + 1);
    const blended = borrow(mask.width, mask.height, 'r32float');
    recorder.dispatch(
      'blendMasks',
      [lower, upper],
      [blended],
      mask.width,
      mask.height,
      new Float32Array([fraction, 0.0, 0.0, 0.0]),
    );
    return blended;
  }

  private encodeInwardFeather(
    mask: GpuTextureHandle,
    width: number,
    recorder: GpuCommandRecorder,
    borrow: TextureBorrower,
  ): GpuTextureHandle {
    const antialiased = borrow(mask.width, mask.height, 'r32float');
    const spread = borrow(mask.width, mask.height, 'r32float');
    const output = borrow(mask.width, mask.height, 'r32float');

    recorder.gaussianBlur(mask, antialiased, INWARD_FEATHER_ANTIALIAS_SIGMA, borrow);
    recorder.gaussianBlur(antialiased, spread, width / 2.0, borrow);
    recorder.dispatch('minimumMasks', [spread, antialiased], [output], mask.width, mask.height);
    return output;
  }
}
